import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Loaded, Loading, useConfirm } from "../../components/ui";
import { useEquipmentTypes, useInvalidate, useSettings, useStoreEquipment, useStoreItems, useStoreStatus } from "../../lib/api";
import { latinDigits, useAuth } from "../../lib/auth";
import { isOpen, useFireBranch } from "../../lib/fireIssues";
import { useServerText } from "../../lib/useServerText";
import { useI18n, type TKey } from "../../lib/i18n";
import { drafts, enqueue, listOutbox, refused, submitPayload, type Draft, type InspectionPayload, type OutboxItem, type SubmitResult } from "../../lib/offline";
import { useOutbox } from "../../lib/outbox";
import { fitToInstalled, freshPayload, fromEarlierWeek, snapshotOf, untouchedSections, type Installed, type QtySnapshot } from "../../lib/inspection";
import { errorCode, errorText } from "../../lib/errors";
import type { EqCode } from "../../lib/types";
import { EqIcon } from "../../components/EqIcon";

type Opt = [string, "ok" | "warn" | "bad"];
const OPTS: Record<string, Opt[]> = {
  hose: [["good", "ok"], ["damaged", "warn"], ["missing", "bad"]],
  valve: [["good", "ok"], ["stiff", "warn"], ["damaged", "warn"]],
  glass: [["good", "ok"], ["broken", "warn"], ["missing", "bad"]],
  system: [["ok", "ok"], ["fault", "bad"]],
  battery: [["good", "ok"], ["low", "warn"], ["failed", "bad"]],
  detectors: [["good", "ok"], ["dirty", "warn"], ["missing", "bad"]],
  mcp: [["good", "ok"], ["damaged", "warn"], ["missing", "bad"]],
  sounders: [["working", "ok"], ["faulty", "warn"], ["missing", "bad"]],
  running: [["running", "ok"], ["not_running", "bad"]],
  tested: [["tested", "ok"], ["not_tested", "bad"]],
};
/** Fire-alarm items and their healthy value. The overall alarm status is calculated from these, never chosen. */
const AL_ITEMS = [["battery", "good"], ["detectors", "good"], ["mcp", "good"], ["sounders", "working"]] as const;
type AlItem = (typeof AL_ITEMS)[number][0];
const alItemBad = (al: InspectionPayload["al"], k: AlItem) => al[k] !== AL_ITEMS.find(([x]) => x === k)![1];
const alBad = (al: InspectionPayload["al"]) => AL_ITEMS.some(([k]) => alItemBad(al, k));
const alMissingComment = (al: InspectionPayload["al"]) => AL_ITEMS.find(([k]) => alItemBad(al, k) && !(al[`${k}_rmk`] ?? "").trim())?.[0];
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)));

export default function Inspect() {
  const { code = "" } = useParams();
  const { t, nf, df, lang } = useI18n();
  const { staff } = useAuth();
  const nav = useNavigate(); const inv = useInvalidate();
  const st = useStoreStatus(); const eq = useStoreEquipment(); const types = useEquipmentTypes(); const settings = useSettings();
  const store = st.data?.find((s) => s.store_code === code);
  const base = eq.data?.find((e) => e.store_code === code);
  const active = useMemo(() => new Set((types.data ?? []).filter((x) => x.active).map((x) => x.code)), [types.data]);
  const storeItems = useStoreItems(); const fire = useFireBranch(code); const txt = useServerText();
  // custom equipment (added by admins) present at this store, in admin-defined order
  const customs = useMemo(() => (types.data ?? []).filter((x) => x.active && (x.kind === "count" || x.kind === "check"))
    .map((x) => ({ type: x, qty: storeItems.data?.find((i) => i.store_code === code && i.type_code === x.code)?.qty ?? 0 }))
    .filter((c) => c.qty > 0), [types.data, storeItems.data, code]);
  const customOf = (c: string) => customs.find((x) => x.type.code === c);
  const typeName = (c: string) => { const x = types.data?.find((y) => y.code === c); return x ? (lang === "ar" ? x.name_ar : x.name_en) : t(`eq_${c}` as TKey); };
  const steps = useMemo<string[]>(() => [...(["p6", "co2", "fs", "hc", "al", "fp"] as EqCode[]).filter((c) => active.has(c)), ...customs.map((c) => c.type.code), "rev"], [active, customs]);
  const requireRemarks = settings.data?.require_remarks_on_issue === true;
  const isAdmin = staff?.role === "admin";
  const doneThisWeek = store?.status === "ok" || store?.status === "issues";

  const [p, setP] = useState<InspectionPayload | null>(null);
  const [step, setStep] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SubmitResult | "queued" | null>(null);
  /** the inspection of the "waiting to send" screen; it turns into the result once it is sent */
  const [waitingId, setWaitingId] = useState("");
  /** true after the first change: opening the form (also from a notification) saves nothing */
  const [keeping, setKeeping] = useState(false);
  const [touched, setTouched] = useState<string[]>([]);
  const [draftAt, setDraftAt] = useState<number | null>(null);
  const [oldDraft, setOldDraft] = useState<Draft | null>(null);
  const [refitted, setRefitted] = useState<string[]>([]);
  const outbox = useOutbox(); const { ask, node: confirmNode } = useConfirm();
  const installed = useMemo<Installed | null>(() => (!base || !storeItems.data || !types.data ? null
    : { p6: base.p6_qty, co2: base.co2_qty, fs: base.fs_qty, hc: base.hc_total, customs: customs.map((c) => ({ code: c.type.code, kind: c.type.kind as "count" | "check", qty: c.qty })) }),
  [base, customs, storeItems.data, types.data]);
  /** the quantities the form is filled against */
  const fitted = useRef<QtySnapshot>({});
  const loaded = useRef(false);
  const submitting = useRef(false);

  function begin(now: Installed) {
    fitted.current = snapshotOf(now);
    setP(freshPayload(uuid(), code, now)); setStep(0); setTouched([]); setRefitted([]); setDraftAt(null); setKeeping(false); setOldDraft(null); setErr("");
  }
  /** `asNew`: a draft of an earlier week becomes this week's inspection (if its old number was already sent, the server would only repeat the old answer) */
  function resume(d: Draft, now: Installed, asNew = false) {
    const r = fitToInstalled(d.payload, d.qty, now); fitted.current = snapshotOf(now);
    setP(asNew ? { ...r.payload, client_id: uuid(), override_reason: undefined } : r.payload);
    setStep(Math.max(0, Math.min(d.step, steps.length - 1))); setTouched((d.touched ?? []).filter((c) => !r.changed.includes(c))); setRefitted(r.changed); setDraftAt(d.updatedAt); setOldDraft(null);
  }
  useEffect(() => {
    if (loaded.current || !staff || !installed) return;
    loaded.current = true;
    void (async () => {
      const queued = (await listOutbox(staff.id).catch(() => [])).find((o) => o.payload.store_code === code);
      if (queued) { setWaitingId(queued.payload.client_id); setResult("queued"); return; }
      const d = await drafts.get(staff.id, code).catch(() => undefined);
      if (!d) begin(installed); else if (fromEarlierWeek(d.updatedAt)) setOldDraft(d); else resume(d, installed);
    })();
  }, [staff, installed, code]);
  // the installed quantities changed while the form is open
  useEffect(() => {
    if (!p || !installed || result) return;
    const r = fitToInstalled(p, fitted.current, installed); fitted.current = snapshotOf(installed);
    if (r.payload !== p) setP(r.payload);
    if (r.changed.length) { setRefitted((l) => [...new Set([...l, ...r.changed])]); setTouched((l) => l.filter((c) => !r.changed.includes(c))); }
  }, [installed]);

  // autosave the draft on every change, once something was changed
  useEffect(() => {
    if (p && staff && !result && keeping) drafts.save({ payload: p, step, owner: staff.id, updatedAt: Date.now(), touched, qty: fitted.current }).catch(() => undefined);
  }, [p, step, touched, keeping]);

  if (st.isLoading || eq.isLoading || types.isLoading) return <Shell title={t("startInspection")}><Loading /></Shell>;
  if (!st.data) return <Shell title={t("startInspection")}><Loaded of={[st]}>{() => null}</Loaded></Shell>;
  if (!store) return <Shell title={t("startInspection")}><div className="banner bad">{errorText(new Error("STORE_NOT_FOUND"), lang)}</div></Shell>;
  if (!eq.data || !types.data || !storeItems.data) return <Shell title={store.name}><Loaded of={[eq, types, storeItems]}>{() => null}</Loaded></Shell>;
  if (!base) return <Shell title={store.name}><div className="banner bad">{t("noBaseTech")}</div></Shell>;

  if (result) return <ResultView title={store.name} shown={result === "queued" ? outbox.done[waitingId] ?? "queued" : result} waiting={outbox.items.find((o) => o.payload.client_id === waitingId)} />;
  if (oldDraft && installed) return (
    <Shell title={store.name}>
      <section className="panel glass" data-testid="old-draft">
        <h2>{t("fi_oldDraftTitle")}</h2>
        <p className="muted num">{store.name} · {store.store_code} · {df(new Date(oldDraft.updatedAt).toISOString(), true)}</p>
        <p>{t("fi_oldDraftText")}</p>
        <div className="fnav" style={{ flexWrap: "wrap" }}>
          <button type="button" className="btn lg" data-testid="draft-restart" onClick={async () => { await drafts.remove(staff!.id, code); begin(installed); }}>{t("fi_draftRestart")}</button>
          <button type="button" className="btn pri lg" data-testid="draft-continue" onClick={() => resume(oldDraft, installed, true)}>{t("continueDraft")}</button>
        </div>
      </section>
    </Shell>
  );
  if (!p) return <Shell title={store.name}><Loading /></Shell>;

  const draftName = `${store.name} — ${df(new Date(draftAt ?? Date.now()).toISOString(), true)}`;
  async function dropDraft(restart: boolean) {
    if (!(await ask(`${t(restart ? "fi_draftRestartAsk" : "fi_draftDeleteAsk")} (${draftName})`, true))) return;
    setKeeping(false);
    await drafts.remove(staff!.id, code);
    if (restart && installed) begin(installed); else nav("/tech");
  }
  const qtyOf = (k: "p6" | "co2" | "fs") => ({ p6: base.p6_qty, co2: base.co2_qty, fs: base.fs_qty })[k];
  const cur = steps[step];
  const upd = (patch: Partial<InspectionPayload>) => { setErr(""); setP({ ...p, ...patch }); setKeeping(true); if (cur !== "rev" && !touched.includes(cur)) setTouched([...touched, cur]); };
  const sumBad = (k: "p6" | "co2" | "fs") => p[k].good + p[k].dmg + p[k].miss !== qtyOf(k);
  const item = (c: string) => p.items?.[c] ?? {};
  const setItem = (c: string, patch: Record<string, unknown>) => upd({ items: { ...(p.items ?? {}), [c]: { ...item(c), ...patch } } });
  const customBad = (c: string) => { const x = customOf(c); const v = item(c); return !!x && x.type.kind === "count" && (v.good ?? 0) + (v.dmg ?? 0) + (v.miss ?? 0) !== x.qty; };
  /** open issues of this equipment: an inspection writes on the newest one unless the person says it is another defect */
  const openOf = (c: string) => (fire.data?.issues ?? []).filter((i) => i.equipment === c && isOpen(i)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const isNew = (c: string) => !!p.new_issues?.includes(c);
  const setNew = (c: string, on: boolean) => upd({ new_issues: on ? [...new Set([...(p.new_issues ?? []), c])] : (p.new_issues ?? []).filter((x) => x !== c) });
  const hasIssue = (k: string): boolean => {
    const cu = customOf(k);
    if (cu) { const v = item(k); return cu.type.kind === "count" ? (v.dmg ?? 0) + (v.miss ?? 0) > 0 : v.ok === false; }
    return builtinIssue(k as EqCode);
  };
  const builtinIssue = (k: EqCode): boolean => {
    switch (k) {
      case "p6": case "co2": case "fs": return p[k].dmg + p[k].miss > 0;
      case "hc": return base.hc_total > 0 && (p.hc.ok < base.hc_total || p.hc.hose !== "good" || p.hc.valve !== "good" || p.hc.glass !== "good");
      case "al": return alBad(p.al);
      case "fp": return p.fp.available && (p.fp.running === "not_running" || p.fp.tested === "not_tested");
    }
  };
  const issues = steps.filter((s) => s !== "rev" && hasIssue(s));

  function validate(k: string): string {
    if (customOf(k)) {
      if (customOf(k)!.type.kind === "check" && item(k).ok === undefined) return errorText(new Error("MISSING_FIELD"), lang);
      if (customBad(k)) return `${t("tallyBad")} ${nf(customOf(k)!.qty)}`;
      if (requireRemarks && hasIssue(k) && !(item(k).rmk ?? "").trim()) return t("remarksRequired");
      return "";
    }
    if (k === "p6" || k === "co2" || k === "fs") { if (sumBad(k)) return `${t("tallyBad")} ${nf(qtyOf(k))}`; }
    if (k === "al" && alMissingComment(p!.al)) return t("itemCommentReq");
    if (k === "fp" && p!.fp.available && (p!.fp.running === "na" || p!.fp.tested === "na")) return errorText(new Error("MISSING_FIELD"), lang);
    // the alarm has a comment per faulty item instead; the server does not ask for a general one
    if (k !== "rev" && k !== "al" && requireRemarks && hasIssue(k) && !((p![k as EqCode] as { rmk?: string }).rmk ?? "").trim()) return t("remarksRequired");
    return "";
  }

  async function submit() {
    if (submitting.current) return;
    for (const s of steps) { const e = validate(s); if (e) { setStep(steps.indexOf(s)); setErr(e); return; } }
    if (doneThisWeek && !(isAdmin && (p!.override_reason ?? "").trim())) { setErr(isAdmin ? errorText(new Error("OVERRIDE_REASON_REQUIRED"), lang) : t("duplicateWeek")); return; }
    // overall alarm status follows the items; comments are sent only for items with a fault
    const al = { ...p!.al, system: alBad(p!.al) ? "fault" : "ok" };
    AL_ITEMS.forEach(([k]) => { if (!alItemBad(al, k)) delete al[`${k}_rmk`]; });
    const payload: InspectionPayload = { ...p!, al, new_issues: p!.new_issues?.filter((c) => issues.includes(c) && openOf(c)), override: doneThisWeek && isAdmin ? true : undefined };
    submitting.current = true; setBusy(true); setErr("");
    try {
      const skipped = installed ? untouchedSections(p!, steps.filter((s) => s !== "rev"), touched, installed) : [];
      const list = skipped.map((s) => `${typeName(s)} (${t(s === "fp" ? "v_na" : "isOk")})`).join(lang === "ar" ? "، " : ", ");
      if (skipped.length && !(await ask(`${t("fi_untouched")} ${list}. ${t("fi_untouchedAsk")}`))) return;
      await sendOrQueue(payload);
    } catch (e) { setErr(errorText(e, lang)); }
    finally { submitting.current = false; setBusy(false); }
  }

  async function sendOrQueue(payload: InspectionPayload) {
    if (!navigator.onLine) {
      await enqueue({ payload, owner: staff!.id, queuedAt: Date.now(), attempts: 0, storeName: store!.name });
      setWaitingId(payload.client_id); setResult("queued"); return;
    }
    try {
      const r = await submitPayload(payload);
      await drafts.remove(staff!.id, code);
      await inv("store-status", "inspections", "issues", "dashboard", "latest-per-store", "fire-branch");
      setResult(r);
    } catch (e) {
      // NETWORK also covers "the server may have saved it but the answer never arrived" (timeout):
      // the queued copy has the same client_id, so the retry returns the saved record instead of a duplicate.
      if (errorCode(e) === "NETWORK") {
        await enqueue({ payload, owner: staff!.id, queuedAt: Date.now(), attempts: 1, storeName: store!.name });
        setWaitingId(payload.client_id); setResult("queued");
      } else setErr(errorText(e, lang));
    }
  }

  const Stepper = ({ k, f, max }: { k: "p6" | "co2" | "fs"; f: "good" | "dmg" | "miss"; max: number }) => (
    <div className="stepper">
      <button type="button" aria-label={`− ${t("fi_less")}: ${t(f)}`} onClick={() => upd({ [k]: { ...p[k], [f]: Math.max(0, p[k][f] - 1) } } as Partial<InspectionPayload>)}>−</button>
      <input className="num" inputMode="numeric" aria-label={t(f)} value={p[k][f]} onChange={(e) => { const v = Math.min(max, Math.max(0, Math.trunc(Number(latinDigits(e.target.value).replace(/[^\d]/g, "")) || 0))); upd({ [k]: { ...p[k], [f]: v } } as Partial<InspectionPayload>); }} />
      <button type="button" aria-label={`+ ${t("fi_more")}: ${t(f)}`} onClick={() => upd({ [k]: { ...p[k], [f]: Math.min(max, p[k][f] + 1) } } as Partial<InspectionPayload>)}>+</button>
    </div>
  );
  const Chips = ({ group, field, label, disabled }: { group: "hc" | "al" | "fp"; field: string; label: string; disabled?: boolean }) => (
    <>
      <div className="q">{label}</div>
      <div className="chips" role="radiogroup" aria-label={label}>
        {OPTS[field].map(([v, c]) => (
          <button key={v} type="button" role="radio" aria-checked={(p[group] as Record<string, unknown>)[field] === v} aria-pressed={(p[group] as Record<string, unknown>)[field] === v}
            className={`chip c-${c}`} disabled={disabled} onClick={() => upd({ [group]: { ...p[group], [field]: v } } as Partial<InspectionPayload>)}>{t(`v_${v}` as TKey)}</button>
        ))}
      </div>
    </>
  );
  const Remarks = ({ k }: { k: EqCode }) => (
    <>
      <div className="q">{t("remarks")}{requireRemarks && k !== "al" && hasIssue(k) ? " *" : ""}</div>
      <textarea className="input" maxLength={1000} aria-label={t("remarks")} value={p[k].rmk ?? ""} onChange={(e) => upd({ [k]: { ...p[k], rmk: e.target.value } } as Partial<InspectionPayload>)} />
    </>
  );

  let body: JSX.Element;
  if (cur === "p6" || cur === "co2" || cur === "fs") {
    const q = qtyOf(cur);
    body = (<>
      <div className="base"><span>{t("installed")}</span><b className="num">{nf(q)}</b></div>
      {(["good", "dmg", "miss"] as const).map((f) => (
        <div className="counter" key={f}><label><i className={`dot ${f === "good" ? "d-ok" : f === "dmg" ? "d-warn" : "d-bad"}`} />{t(f)}</label>{Stepper({ k: cur, f: f, max: q })}</div>
      ))}
      <div className={`tally ${sumBad(cur) ? "bad" : "ok"}`} aria-live="polite">
        {sumBad(cur) ? `${t("tallyBad")} ${nf(q)} — ${t("now")} ${nf(p[cur].good + p[cur].dmg + p[cur].miss)}` : `✓ ${t("tallyOk")} (${nf(q)})`}
      </div>
      {Remarks({ k: cur })}
    </>);
  } else if (cur === "hc") {
    body = (<>
      <div className="base"><span>{t("installed")}</span><b className="num">{nf(base.hc_total)}</b></div>
      <div className="counter"><label><i className="dot d-ok" />{t("hcOk")}</label>
        <div className="stepper">
          <button type="button" aria-label={`− ${t("fi_less")}: ${t("hcOk")}`} onClick={() => upd({ hc: { ...p.hc, ok: Math.max(0, p.hc.ok - 1) } })}>−</button>
          <input className="num" inputMode="numeric" aria-label={t("hcOk")} value={p.hc.ok} onChange={(e) => upd({ hc: { ...p.hc, ok: Math.min(base.hc_total, Math.max(0, Math.trunc(Number(latinDigits(e.target.value).replace(/[^\d]/g, "")) || 0))) } })} />
          <button type="button" aria-label={`+ ${t("fi_more")}: ${t("hcOk")}`} onClick={() => upd({ hc: { ...p.hc, ok: Math.min(base.hc_total, p.hc.ok + 1) } })}>+</button>
        </div>
      </div>
      {Chips({ group: "hc", field: "hose", label: t("hose") })}{Chips({ group: "hc", field: "valve", label: t("valve") })}{Chips({ group: "hc", field: "glass", label: t("glass") })}
      {Remarks({ k: "hc" })}
    </>);
  } else if (cur === "al") {
    body = (<>
      {AL_ITEMS.map(([k]) => (
        <div key={k}>
          {Chips({ group: "al", field: k, label: t(k) })}
          {alItemBad(p.al, k) && (
            <label className="field" style={{ marginTop: 8 }}>
              <span>{t("itemComment")} *</span>
              <textarea className="input" maxLength={1000} aria-required="true" aria-label={`${t("itemComment")} — ${t(k)}`} data-testid={`al-${k}-rmk`}
                value={p.al[`${k}_rmk`] ?? ""} onChange={(e) => upd({ al: { ...p.al, [`${k}_rmk`]: e.target.value } })} />
              {!(p.al[`${k}_rmk`] ?? "").trim() && <span className="err">{t("itemCommentReq")}</span>}
            </label>
          )}
        </div>
      ))}
      <div className="q">{t("alOverallAuto")}</div>
      <div className={`banner ${alBad(p.al) ? "bad" : "ok"}`} role="status" aria-live="polite" data-testid="al-overall">
        <b>{t(alBad(p.al) ? "v_fault" : "v_ok")}</b>
      </div>
      <p className="code" style={{ margin: "6px 0 0" }}>{t("alOverallAutoHint")}</p>
      {Remarks({ k: "al" })}
    </>);
  } else if (customOf(cur)) {
    const cu = customOf(cur)!; const v = item(cur);
    body = cu.type.kind === "count" ? (<>
      <div className="base"><span>{t("installed")}</span><b className="num">{nf(cu.qty)}</b></div>
      {(["good", "dmg", "miss"] as const).map((f) => (
        <div className="counter" key={f}><label><i className={`dot ${f === "good" ? "d-ok" : f === "dmg" ? "d-warn" : "d-bad"}`} />{t(f)}</label>
          <div className="stepper">
            <button type="button" aria-label={`− ${t("fi_less")}: ${t(f)}`} onClick={() => setItem(cur, { [f]: Math.max(0, (v[f] ?? 0) - 1) })}>−</button>
            <input className="num" inputMode="numeric" aria-label={t(f)} value={v[f] ?? 0} onChange={(e) => setItem(cur, { [f]: Math.min(cu.qty, Math.max(0, Math.trunc(Number(latinDigits(e.target.value).replace(/[^\d]/g, "")) || 0))) })} />
            <button type="button" aria-label={`+ ${t("fi_more")}: ${t(f)}`} onClick={() => setItem(cur, { [f]: Math.min(cu.qty, (v[f] ?? 0) + 1) })}>+</button>
          </div>
        </div>
      ))}
      <div className={`tally ${customBad(cur) ? "bad" : "ok"}`} aria-live="polite">
        {customBad(cur) ? `${t("tallyBad")} ${nf(cu.qty)} — ${t("now")} ${nf((v.good ?? 0) + (v.dmg ?? 0) + (v.miss ?? 0))}` : `✓ ${t("tallyOk")} (${nf(cu.qty)})`}
      </div>
    </>) : (<>
      <div className="q">{typeName(cur)}</div>
      <div className="chips" role="radiogroup">
        <button type="button" role="radio" aria-checked={v.ok === true} aria-pressed={v.ok === true} className="chip c-ok" onClick={() => setItem(cur, { ok: true })}>{t("isOk")}</button>
        <button type="button" role="radio" aria-checked={v.ok === false} aria-pressed={v.ok === false} className="chip c-bad" onClick={() => setItem(cur, { ok: false })}>{t("hasProblem")}</button>
      </div>
    </>);
    body = (<>{body}
      <div className="q">{t("remarks")}{requireRemarks && hasIssue(cur) ? " *" : ""}</div>
      <textarea className="input" maxLength={1000} aria-label={t("remarks")} value={v.rmk ?? ""} onChange={(e) => setItem(cur, { rmk: e.target.value })} />
    </>);
  } else if (cur === "fp") {
    body = (<>
      <div className="q">{t("fpHas")}</div>
      <div className="chips" role="radiogroup">
        <button type="button" role="radio" aria-checked={p.fp.available} aria-pressed={p.fp.available} className="chip c-ok" onClick={() => upd({ fp: { ...p.fp, available: true, running: p.fp.running === "na" ? "running" : p.fp.running, tested: p.fp.tested === "na" ? "tested" : p.fp.tested } })}>{t("yes")}</button>
        <button type="button" role="radio" aria-checked={!p.fp.available} aria-pressed={!p.fp.available} className="chip c-warn" onClick={() => upd({ fp: { ...p.fp, available: false, running: "na", tested: "na" } })}>{t("no")}</button>
      </div>
      {Chips({ group: "fp", field: "running", label: t("fpRunning"), disabled: !p.fp.available })}
      {Chips({ group: "fp", field: "tested", label: t("fpTested"), disabled: !p.fp.available })}
      {Remarks({ k: "fp" })}
    </>);
  } else {
    body = (<>
      <div className="rev">
        {steps.filter((s) => s !== "rev").map((s) => (
          <button key={s} type="button" className="r" onClick={() => setStep(steps.indexOf(s))} style={{ textAlign: "start" }}>
            <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}><EqIcon code={s} icon={customOf(s)?.type.icon} size={20} />{typeName(s)}</span>
            <span className={`pill ${hasIssue(s) ? "p-warn" : s === "fp" && !p.fp.available ? "p-none" : "p-ok"}`}>{s === "p6" || s === "co2" || s === "fs" ? `${nf(p[s].good)}/${nf(qtyOf(s))}` : s === "hc" ? `${nf(p.hc.ok)}/${nf(base.hc_total)}` : customOf(s)?.type.kind === "count" ? `${nf(item(s).good ?? 0)}/${nf(customOf(s)!.qty)}` : t(s === "fp" && !p.fp.available ? "v_na" : hasIssue(s) ? "ov_warn" : "ov_ok")}</span>
          </button>
        ))}
      </div>
      <div className="q" style={{ marginTop: 18 }}>{issues.length ? t("willOpen") : t("noIssuesFound")}</div>
      {issues.map((s) => { const was = openOf(s); return (
        <div key={s} className="banner warn" style={{ marginBottom: 6, display: "grid", gap: 6 }} data-testid={`rev-issue-${s}`}>
          <b>{typeName(s)}</b>
          {was && <>
            <span>{t("fr_openHere")} {txt.issue(was.description)} <span className="code num">{was.issue_code}</span></span>
            <span className="chips" role="radiogroup" aria-label={typeName(s)} style={{ margin: 0 }}>
              {([[false, "fr_sameShort"], [true, "fr_newShort"]] as const).map(([v, k]) => <button key={k} type="button" role="radio" aria-checked={isNew(s) === v} aria-pressed={isNew(s) === v} className="chip" onClick={() => setNew(s, v)}>{t(k)}</button>)}
            </span>
          </>}
        </div>); })}
      <div className="q">{t("generalRemarks")}</div>
      <textarea className="input" maxLength={2000} aria-label={t("generalRemarks")} value={p.general_remarks ?? ""} onChange={(e) => upd({ general_remarks: e.target.value })} />
      {doneThisWeek && (isAdmin
        ? <><div className="q">{t("overrideReason")}</div><input className="input" maxLength={300} aria-label={t("overrideReason")} value={p.override_reason ?? ""} onChange={(e) => upd({ override_reason: e.target.value })} /></>
        : <div className="banner bad" style={{ marginTop: 12 }}>{t("duplicateWeek")}</div>)}
    </>);
  }

  const stepName = (s: string) => (s === "rev" ? t("review") : typeName(s));
  return (
    <Shell title={store.name}>
      {confirmNode}
      {!navigator.onLine && <div className="banner warn">{t("offline")}</div>}
      {draftAt !== null && (
        <div className="banner info" data-testid="draft-banner">
          <span style={{ flex: "1 1 200px" }}>{t("fi_draftFrom")} {df(new Date(draftAt).toISOString(), true)}</span>
          <button type="button" className="btn" onClick={() => dropDraft(true)} data-testid="draft-restart">{t("fi_draftRestart")}</button>
        </div>
      )}
      {refitted.length > 0 && <div className="banner warn" role="status" data-testid="draft-refitted"><span>{t("fi_qtyChanged")} {refitted.map(typeName).join(lang === "ar" ? "، " : ", ")}</span></div>}
      <div className="wiz">
        <ol className="steps glass">
          {steps.map((s, i) => (
            <li key={s} className={i < step ? "done" : i === step ? "cur" : ""}>
              <span className="n num">{i < step ? "✓" : s === "rev" ? nf(i + 1) : <EqIcon code={s} icon={customOf(s)?.type.icon} size={17} />}</span>{stepName(s)}
            </li>
          ))}
        </ol>
        <section className="panel glass">
          <div className="mprog" aria-hidden="true">{steps.map((s, i) => <i key={s} className={i < step ? "done" : i === step ? "cur" : ""} />)}</div>
          <h2 style={{ display: "flex", alignItems: "center", gap: 12 }}>{cur !== "rev" && <span className="eqicon-badge" style={{ background: "var(--hero)" }}><EqIcon code={cur} icon={customOf(cur)?.type.icon} size={24} /></span>}{stepName(cur)}</h2>
          <p className="muted num" style={{ margin: "0 0 16px" }}>{store.name} · {store.store_code} · {nf(step + 1)}/{nf(steps.length)}</p>
          {body}
          {err && <div className="banner bad" role="alert" style={{ marginTop: 14 }}>{err}</div>}
          <div className="fnav">
            {step > 0 && <button type="button" className="btn lg" onClick={() => { setErr(""); setStep(step - 1); window.scrollTo(0, 0); }}>{t("back")}</button>}
            {cur === "rev"
              ? <button type="button" className="btn pri lg" disabled={busy} onClick={submit}>{busy ? t("submitting") : t("submit")}</button>
              : <button type="button" className="btn pri lg" onClick={() => { const e = validate(cur); if (e) { setErr(e); return; } setStep(step + 1); window.scrollTo(0, 0); }}>{t("next")}</button>}
          </div>
          {(keeping || draftAt !== null) && (
            <p className="code" style={{ textAlign: "center", marginTop: 10 }}>{t("draftSaved")}{" "}
              <button type="button" className="btn ghost sm" onClick={() => dropDraft(false)} data-testid="draft-delete">{t("discardDraft")}</button></p>
          )}
        </section>
      </div>
    </Shell>
  );
}

function ResultView({ title, shown, waiting }: { title: string; shown: SubmitResult | "queued"; waiting?: OutboxItem }) {
  const { t, nf, lang } = useI18n(); const nav = useNavigate();
  const queued = shown === "queued";
  // a repeated answer has no list of issues: show the saved overall state instead of "no issues"
  const all = queued ? [] : shown.issues ?? []; const opened = all.filter((i) => !i.same).length; const added = all.length - opened; const warn = !queued && shown.overall === "warn";
  return (
    <Shell title={title}>
      <div className="panel glass" style={{ textAlign: "center", padding: "32px 16px" }} data-testid="inspection-result">
        <div style={{ width: 76, height: 76, margin: "0 auto 14px", borderRadius: "50%", display: "grid", placeItems: "center", background: queued ? "var(--caution-fill)" : "var(--safe-fill)", color: "#fff", fontSize: 34 }}>{queued ? "⏳" : "✓"}</div>
        <h2>{queued ? t("pendingSync") : t("submitted")}</h2>
        <p className="muted2">{queued ? t("queued") : `${t("inspectionCode")}: ${shown.code}`}</p>
        {queued && waiting && refused(waiting) && <div className="banner bad" role="alert"><span>{errorText(new Error(waiting.lastError), lang)}</span></div>}
        {!queued && <p><span className={`pill ${opened || warn ? "p-warn" : "p-ok"}`}>{opened || added ? [opened && `${nf(opened)} ${t("fi_opened")}`, added && `${nf(added)} ${t("fr_addedCount")}`].filter(Boolean).join(" · ") : warn ? t("ov_warn") : t("noIssuesFound")}</span></p>}
        <button className="btn pri lg" onClick={() => nav("/tech")}>{t("backToStores")}</button>
      </div>
    </Shell>
  );
}

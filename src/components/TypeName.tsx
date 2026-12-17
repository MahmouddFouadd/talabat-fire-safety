import { useTypeName } from "../lib/catalog";

/** An equipment type's name from the admin-managed catalog (falls back to the built-in translation / the code). */
export function TypeName({ code }: { code: string | null | undefined }) {
  const name = useTypeName();
  return <>{name(code)}</>;
}

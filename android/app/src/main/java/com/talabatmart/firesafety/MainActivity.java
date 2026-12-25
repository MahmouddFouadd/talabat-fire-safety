package com.talabatmart.firesafety;

import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

import java.util.Locale;

/**
 * Android 15 and later draw the app under the status and navigation bars, and older WebViews tell the page that the
 * bars are 0 high. The page gets their real size (--nat-*, used by src/index.css), and the page ends above the keyboard,
 * so a title, a field or a button is never covered.
 */
public class MainActivity extends BridgeActivity {
    private Insets bars = Insets.NONE;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM || getBridge() == null) return; // older versions keep the app between the bars
        final WebView web = getBridge().getWebView();
        final View parent = (View) web.getParent();
        ViewCompat.setOnApplyWindowInsetsListener(parent, (view, all) -> {
            Insets keyboard = all.getInsets(WindowInsetsCompat.Type.ime());
            Insets b = all.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            boolean typing = keyboard.bottom > b.bottom;
            view.setPadding(0, 0, 0, typing ? keyboard.bottom : 0);
            bars = typing ? Insets.of(b.left, b.top, b.right, 0) : b;
            tell(web);
            // the page reads the sizes from here only; a newer WebView must not count them a second time
            return WindowInsetsCompat.CONSUMED;
        });
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView view) {
                tell(view);
            }
        });
        ViewCompat.requestApplyInsets(parent);
    }

    private void tell(WebView web) {
        float d = getResources().getDisplayMetrics().density;
        web.evaluateJavascript(String.format(Locale.ROOT,
            "(function(s){s.setProperty('--nat-top','%.1fpx');s.setProperty('--nat-bottom','%.1fpx');s.setProperty('--nat-left','%.1fpx');s.setProperty('--nat-right','%.1fpx')})(document.documentElement.style)",
            bars.top / d, bars.bottom / d, bars.left / d, bars.right / d), null);
    }
}

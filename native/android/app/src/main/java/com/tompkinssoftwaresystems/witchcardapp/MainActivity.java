package com.tompkinssoftwaresystems.witchcardapp;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // After super.onCreate, once Capacitor has switched from the launch theme to the no-action-bar theme.
        // The app draws under the system bars; the web app pads its header and tab bar with the safe-area insets.
        EdgeToEdge.enable(this);
        // Text follows the phone's font size up to 130%. Past that the layout cannot hold it yet: names
        // are cut and the rest of the wallet drops off the screen, so larger settings stop at 130%.
        float scale = getResources().getConfiguration().fontScale;
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings().setTextZoom(Math.round(100 * Math.min(scale, 1.3f)));
        }
    }
}

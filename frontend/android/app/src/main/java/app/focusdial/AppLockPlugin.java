package app.focusdial;

import android.os.Build;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Optional app lock (Settings → Privacy → "Lock with fingerprint"): the
 * phone's own fingerprint / face / PIN prompt when the app opens or comes
 * back after a while (src/native.js + AppLock in the web app). It hides
 * the screen from someone picking up an unlocked phone; it is not
 * encryption, and the web app decides when to ask.
 *
 *   status()        -> { available, reason? }
 *   authenticate()  -> resolves { ok: true } or rejects
 */
@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {

    private static int authenticators() {
        // Device PIN/pattern as a fallback needs Android 11+ in this combo;
        // older phones get biometrics with a "Use PIN" fallback below.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        }
        return BiometricManager.Authenticators.BIOMETRIC_WEAK;
    }

    @PluginMethod
    public void status(PluginCall call) {
        int r = BiometricManager.from(getContext()).canAuthenticate(authenticators());
        JSObject ret = new JSObject();
        ret.put("available", r == BiometricManager.BIOMETRIC_SUCCESS);
        if (r == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) ret.put("reason", "none-enrolled");
        else if (r != BiometricManager.BIOMETRIC_SUCCESS) ret.put("reason", "unavailable");
        call.resolve(ret);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        if (!(getActivity() instanceof FragmentActivity)) {
            call.reject("unavailable");
            return;
        }
        FragmentActivity activity = (FragmentActivity) getActivity();
        activity.runOnUiThread(() -> {
            try {
                BiometricPrompt prompt = new BiometricPrompt(
                    activity,
                    ContextCompat.getMainExecutor(activity),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            JSObject ret = new JSObject();
                            ret.put("ok", true);
                            call.resolve(ret);
                        }

                        @Override
                        public void onAuthenticationError(int code, CharSequence message) {
                            // Cancelled, too many tries, etc. The app stays locked
                            // and offers to try again.
                            call.reject(message == null ? "cancelled" : message.toString(), String.valueOf(code));
                        }
                        // onAuthenticationFailed (one wrong finger) keeps the prompt
                        // open, so it needs no handling here.
                    }
                );
                BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Unlock FocusDial")
                    .setAllowedAuthenticators(authenticators());
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                    // Biometric-only needs an explicit cancel button.
                    info.setNegativeButtonText("Cancel");
                }
                prompt.authenticate(info.build());
            } catch (Exception e) {
                call.reject("unavailable");
            }
        });
    }
}

package app.focusdial;

import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleEventObserver;
import androidx.lifecycle.LifecycleOwner;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Optional app lock (Settings → This phone → "Lock with fingerprint"): the
 * phone's own fingerprint / face / PIN prompt when the app opens or comes
 * back (src/native.js + AppLockScreen in App.jsx). It hides the screen
 * from someone picking up an unlocked phone; it is not encryption, and the
 * web app decides when to ask.
 *
 *   status()        -> { available, reason? }
 *   authenticate()  -> resolves { ok: true } or rejects with a code
 *
 * Asking while the app isn't in front (Dec 2026 bug): with "Lock after:
 * Immediately" the web app asks as the app leaves, and Capacitor only
 * reports leaving after Android has saved the activity's state. A
 * BiometricPrompt started then is silently dropped (no callback at all),
 * so the request hung and the Unlock button did nothing. Now a request
 * made while the app isn't resumed waits and shows the moment it is.
 * Only one request is kept: a newer one replaces a waiting one (the old
 * rejects with "superseded"), and one made while a prompt is on screen
 * rejects with "busy". The web app ignores both codes.
 */
@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {
    private PluginCall waiting;
    private boolean showing;
    private LifecycleEventObserver resumeObserver;

    private static int authenticators() {
        // Device PIN/pattern as a fallback needs Android 11+ in this combo;
        // older phones get biometrics with a Cancel button.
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
            call.reject("unavailable", "unavailable");
            return;
        }
        FragmentActivity activity = (FragmentActivity) getActivity();
        activity.runOnUiThread(() -> {
            if (showing) {
                call.reject("A fingerprint prompt is already open", "busy");
                return;
            }
            if (waiting != null) waiting.reject("Replaced by a newer request", "superseded");
            waiting = call;
            if (inFront(activity)) show(activity);
            else showWhenResumed(activity);
        });
    }

    private static boolean inFront(FragmentActivity a) {
        return a.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)
            && !a.getSupportFragmentManager().isStateSaved();
    }

    private void showWhenResumed(FragmentActivity activity) {
        if (resumeObserver != null) return; // already waiting
        resumeObserver = new LifecycleEventObserver() {
            @Override
            public void onStateChanged(LifecycleOwner source, Lifecycle.Event event) {
                if (event != Lifecycle.Event.ON_RESUME) return;
                source.getLifecycle().removeObserver(this);
                resumeObserver = null;
                // Next turn of the main loop, once the activity has fully
                // resumed (its fragments can be shown again).
                new Handler(Looper.getMainLooper()).post(() -> {
                    if (waiting != null && !showing) show(activity);
                });
            }
        };
        activity.getLifecycle().addObserver(resumeObserver);
    }

    private void show(FragmentActivity activity) {
        final PluginCall call = waiting;
        waiting = null;
        if (call == null) return;
        showing = true;
        try {
            BiometricPrompt prompt = new BiometricPrompt(
                activity,
                ContextCompat.getMainExecutor(activity),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        showing = false;
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        call.resolve(ret);
                    }

                    @Override
                    public void onAuthenticationError(int code, CharSequence message) {
                        // Cancelled, too many tries, etc. The app stays locked
                        // and the Unlock button asks again.
                        showing = false;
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
            showing = false;
            call.reject("unavailable", "unavailable");
        }
    }
}

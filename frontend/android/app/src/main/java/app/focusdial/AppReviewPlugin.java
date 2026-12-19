package app.focusdial;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewInfo;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/**
 * Google Play's in-app review card ("Enjoying FocusDial?"), asked for by
 * the web app at a good moment: right after a strong week, at most once a
 * quarter (src/native.js maybeAskForReview). Play itself decides whether
 * the card actually appears and limits how often, and it only works for
 * an app installed from Play; otherwise this quietly does nothing.
 */
@CapacitorPlugin(name = "AppReview")
public class AppReviewPlugin extends Plugin {

    @PluginMethod
    public void request(PluginCall call) {
        try {
            ReviewManager manager = ReviewManagerFactory.create(getContext());
            manager.requestReviewFlow().addOnCompleteListener(task -> {
                if (!task.isSuccessful() || getActivity() == null) {
                    call.resolve();
                    return;
                }
                ReviewInfo info = task.getResult();
                manager.launchReviewFlow(getActivity(), info).addOnCompleteListener(done -> call.resolve());
            });
        } catch (Exception e) {
            call.resolve();
        }
    }
}

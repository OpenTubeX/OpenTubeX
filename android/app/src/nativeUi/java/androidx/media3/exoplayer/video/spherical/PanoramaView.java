package androidx.media3.exoplayer.video.spherical;

import android.content.Context;
import android.graphics.SurfaceTexture;
import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.opengl.Matrix;
import android.os.Handler;
import android.os.Looper;
import android.view.Surface;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.video.VideoFrameMetadataListener;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;
import org.opentubex.app.player.stage.VrCamera;

/**
 * Draws what a {@link VrCamera} sees of a panorama, also for each eye, side by side. {@link SphericalGLSurfaceView}
 * takes the touches itself and always draws one picture, so this puts its parts together, which only this package can see.
 */
@OptIn(markerClass = UnstableApi.class)
public final class PanoramaView extends GLSurfaceView {
    private final SphericalGLSurfaceView.VideoSurfaceListener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SceneRenderer scene = new SceneRenderer();
    @Nullable private SurfaceTexture texture;
    @Nullable private Surface surface;
    private volatile boolean isStereoscopic;

    public PanoramaView(Context context, VrCamera camera, SphericalGLSurfaceView.VideoSurfaceListener listener) {
        super(context);
        this.listener = listener;
        setEGLContextClientVersion(2);
        setRenderer(new Eyes(camera));
    }

    public VideoFrameMetadataListener getVideoFrameMetadataListener() {
        return scene;
    }

    public CameraMotionListener getCameraMotionListener() {
        return scene;
    }

    /** @param stereoMode how the video holds the pictures of both eyes, unless it says so itself */
    public void setDefaultStereoMode(int stereoMode) {
        scene.setDefaultStereoMode(stereoMode);
    }

    public void setStereoscopic(boolean stereoscopic) {
        isStereoscopic = stereoscopic;
    }

    @Override
    protected void onDetachedFromWindow() {
        // Ends the thread that draws, which waits for what it has posted.
        super.onDetachedFromWindow();
        main.post(() -> {
            if (surface != null) listener.onVideoSurfaceDestroyed(surface);
            showOn(null);
        });
    }

    private void showOn(@Nullable SurfaceTexture next) {
        SurfaceTexture oldTexture = texture;
        Surface oldSurface = surface;
        texture = next;
        surface = next == null ? null : new Surface(next);
        if (surface != null) listener.onVideoSurfaceCreated(surface);
        if (oldTexture != null) oldTexture.release();
        if (oldSurface != null) oldSurface.release();
    }

    private final class Eyes implements GLSurfaceView.Renderer {
        private final VrCamera camera;
        private final float[] projection = new float[16];
        private final float[] view = new float[16];
        private final float[] viewProjection = new float[16];
        private int width;
        private int height;

        Eyes(VrCamera camera) {
            this.camera = camera;
        }

        @Override
        public void onSurfaceCreated(GL10 gl, EGLConfig config) {
            SurfaceTexture created = scene.init();
            main.post(() -> showOn(created));
        }

        @Override
        public void onSurfaceChanged(GL10 gl, int width, int height) {
            this.width = width;
            this.height = height;
        }

        @Override
        public void onDrawFrame(GL10 gl) {
            VrCamera.View now = camera.getView();
            int eyes = isStereoscopic ? 2 : 1;
            int eyeWidth = width / eyes;
            float aspectRatio = (float) eyeWidth / height;
            camera.setAspectRatio(aspectRatio);
            Matrix.perspectiveM(projection, 0, now.getFieldOfView(), aspectRatio, 0.1f, 100);
            Matrix.setRotateM(view, 0, -now.getPitch(), 1, 0, 0);
            Matrix.rotateM(view, 0, now.getYaw(), 0, 1, 0);
            Matrix.multiplyMM(viewProjection, 0, projection, 0, view, 0);
            // The scene clears everything before it draws, which must not reach the other eye.
            GLES20.glEnable(GLES20.GL_SCISSOR_TEST);
            for (int eye = 0; eye < eyes; eye++) {
                GLES20.glViewport(eye * eyeWidth, 0, eyeWidth, height);
                GLES20.glScissor(eye * eyeWidth, 0, eyeWidth, height);
                scene.drawFrame(viewProjection, eye == 1);
            }
        }
    }
}

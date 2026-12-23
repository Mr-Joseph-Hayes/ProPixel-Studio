package studio.propixel.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Saves finished work to the phone's gallery and reads the names of files opened from other apps. */
@CapacitorPlugin(name = "Gallery")
public class GalleryPlugin extends Plugin {

    private static class Job {

        Uri uri;
        OutputStream out;
    }

    private final Map<String, Job> jobs = new ConcurrentHashMap<>();

    private ContentResolver files() {
        return getContext().getContentResolver();
    }

    /** Files wait as "pending" until every part has arrived, so a half-written file never shows up. */
    @PluginMethod
    public void begin(PluginCall call) {
        String name = call.getString("name", "ProPixel");
        String mime = call.getString("mime", "application/octet-stream");
        Uri home;
        String folder;
        if (mime.startsWith("image/")) {
            home = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            folder = Environment.DIRECTORY_PICTURES;
        } else if (mime.startsWith("video/")) {
            home = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
            folder = Environment.DIRECTORY_MOVIES;
        } else if (mime.startsWith("audio/")) {
            home = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
            folder = Environment.DIRECTORY_MUSIC;
        } else {
            home = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            folder = Environment.DIRECTORY_DOWNLOADS;
        }
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, folder + "/ProPixel");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Job job = new Job();
        try {
            job.uri = files().insert(home, v);
            job.out = files().openOutputStream(job.uri);
            String id = job.uri.toString();
            jobs.put(id, job);
            JSObject r = new JSObject();
            r.put("id", id);
            r.put("folder", folder + "/ProPixel");
            call.resolve(r);
        } catch (Exception e) {
            if (job.uri != null) files().delete(job.uri, null, null);
            call.reject("The phone did not allow saving this file.", e);
        }
    }

    @PluginMethod
    public void write(PluginCall call) {
        Job job = jobs.get(call.getString("id", ""));
        if (job == null) {
            call.reject("This file is no longer open.");
            return;
        }
        try {
            job.out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            call.reject("The phone may be out of space.", e);
        }
    }

    @PluginMethod
    public void end(PluginCall call) {
        Job job = jobs.remove(call.getString("id", ""));
        if (job == null) {
            call.reject("This file is no longer open.");
            return;
        }
        boolean keep = Boolean.TRUE.equals(call.getBoolean("keep", true));
        try {
            job.out.close();
            if (keep) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                files().update(job.uri, v, null, null);
            } else {
                files().delete(job.uri, null, null);
            }
            call.resolve();
        } catch (Exception e) {
            files().delete(job.uri, null, null);
            call.reject("The file could not be finished.", e);
        }
    }

    @PluginMethod
    public void describe(PluginCall call) {
        Uri uri = Uri.parse(call.getString("url", ""));
        JSObject r = new JSObject();
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = files().query(uri, null, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (i >= 0) r.put("name", c.getString(i));
                }
            } catch (Exception ignored) {
                // The other app keeps the name to itself, so the caller falls back to the address.
            }
            r.put("mime", files().getType(uri));
        }
        call.resolve(r);
    }
}

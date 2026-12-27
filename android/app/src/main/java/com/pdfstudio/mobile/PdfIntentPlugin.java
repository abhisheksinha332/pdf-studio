package com.pdfstudio.mobile;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.util.UUID;

@CapacitorPlugin(name = "PdfIntent")
public class PdfIntentPlugin extends Plugin {

    @PluginMethod
    public void getPendingPdf(PluginCall call) {
        Intent intent = getActivity().getIntent();
        Uri uri = intent == null ? null : intent.getData();
        if (uri == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            call.resolve(new JSObject());
            return;
        }

        String name = getDisplayName(uri);
        File importedDir = new File(getContext().getCacheDir(), "opened-pdfs");
        if (!importedDir.exists() && !importedDir.mkdirs()) {
            call.reject("PDF Studio could not prepare the PDF.");
            return;
        }

        String safeName = name.replaceAll("[^\\p{L}\\p{N}._-]", "_");
        if (safeName.isEmpty()) safeName = "document.pdf";
        if (!safeName.toLowerCase().endsWith(".pdf")) safeName += ".pdf";
        File importedFile = new File(importedDir, UUID.randomUUID().toString() + "-" + safeName);

        try (InputStream input = getContext().getContentResolver().openInputStream(uri);
             FileOutputStream output = new FileOutputStream(importedFile)) {
            if (input == null) throw new IOException("The selected PDF could not be opened.");
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
        } catch (Exception error) {
            importedFile.delete();
            call.reject("PDF Studio could not read the selected PDF.", error);
            return;
        }

        getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        JSObject result = new JSObject();
        result.put("path", importedFile.getAbsolutePath());
        result.put("name", safeName);
        call.resolve(result);
    }

    @PluginMethod
    public void removeImportedPdf(PluginCall call) {
        String path = call.getString("path");
        if (path != null) {
            try {
                File importedDir = new File(getContext().getCacheDir(), "opened-pdfs").getCanonicalFile();
                File candidate = new File(path).getCanonicalFile();
                if (importedDir.equals(candidate.getParentFile())) candidate.delete();
            } catch (IOException ignored) {
                // The cache file can be cleaned up by Android if it cannot be removed here.
            }
        }
        call.resolve();
    }

    private String getDisplayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(
            uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) {
                    String name = cursor.getString(index);
                    if (name != null && !name.trim().isEmpty()) return name.trim();
                }
            }
        } catch (Exception ignored) {
            // Use a safe fallback when the provider does not expose a display name.
        }
        String segment = uri.getLastPathSegment();
        return segment == null || segment.trim().isEmpty() ? "document.pdf" : segment;
    }
}

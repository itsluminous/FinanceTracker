package com.itsluminous.personalfinance.applinks;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.junit.Test;

/**
 * The App Links host is written in three places: the manifest's verified intent filter, AppLink.HOST
 * and the assetlinks template the website serves. They must agree, or links stop opening the app.
 * Gradle runs unit tests from the module directory (android/app).
 */
public class AppLinkManifestTest {

    private static final String PACKAGE = "com.itsluminous.personalfinance";

    private static String read(String path) throws IOException {
        return new String(Files.readAllBytes(Paths.get(path)), StandardCharsets.UTF_8);
    }

    private static List<String> all(Pattern p, String text) {
        List<String> out = new ArrayList<>();
        Matcher m = p.matcher(text);
        while (m.find()) out.add(m.group(1));
        return out;
    }

    @Test
    public void theVerifiedFilterClaimsExactlyAppLinkHost() throws IOException {
        String manifest = read("src/main/AndroidManifest.xml");
        assertTrue(manifest.contains("android:autoVerify=\"true\""));
        List<String> hosts = all(Pattern.compile("android:host=\"([^\"]+)\""), manifest);
        assertEquals(1, hosts.size());
        assertEquals(AppLink.HOST, hosts.get(0));
        assertEquals("the-finance-tracker-app.vercel.app", AppLink.HOST);
        List<String> schemes = all(Pattern.compile("android:scheme=\"([^\"]+)\""), manifest);
        assertEquals(1, schemes.size());
        assertEquals("https", schemes.get(0));
    }

    @Test
    public void theAssetlinksTemplateNamesThisApp() throws IOException {
        Path template = Paths.get("../../docs/android/assetlinks.template.json");
        String json = read(template.toString());
        assertTrue(json.contains("\"package_name\": \"" + PACKAGE + "\""));
        assertTrue(json.contains("delegate_permission/common.handle_all_urls"));
    }
}

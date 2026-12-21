package com.itsluminous.personalfinance.screenawake;

import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * The plugin is registered in MainActivity before the bridge is built (local plugins registered
 * after super.onCreate are never loaded), and the app's script asks for it by the same name.
 * Gradle runs unit tests from the module directory (android/app).
 */
public class ScreenAwakeRegistrationTest {

    private static String read(String path) throws IOException {
        return new String(Files.readAllBytes(Paths.get(path)), StandardCharsets.UTF_8);
    }

    @Test
    public void mainActivityRegistersThePluginBeforeTheBridge() throws IOException {
        String main = read("src/main/java/com/itsluminous/personalfinance/MainActivity.java");
        int register = main.indexOf("registerPlugin(ScreenAwakePlugin.class);");
        int bridge = main.indexOf("super.onCreate(savedInstanceState);");
        assertTrue("MainActivity does not register ScreenAwakePlugin", register >= 0);
        assertTrue("ScreenAwakePlugin is registered after the bridge is built", bridge > register);
    }

    @Test
    public void theScriptAsksForThePluginByItsNativeName() throws IOException {
        String plugin = read("src/main/java/com/itsluminous/personalfinance/screenawake/ScreenAwakePlugin.java");
        String script = read("../../lib/refresh-ui/screen-awake.ts");
        assertTrue(plugin.contains("@CapacitorPlugin(name = \"ScreenAwake\")"));
        assertTrue(script.contains("registerPlugin<ScreenAwakePlugin>('ScreenAwake')"));
    }
}

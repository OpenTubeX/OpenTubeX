package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.webkit.WebView;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class MobileTabSelectionTest {
    private static final String STORE = "document.querySelector('#app').__vue_app__.config.globalProperties.$store";
    /**
     * The swipe classes render before the next frame moves the swiping tabs into place, see
     * applyPageSwipeTransform, so geometry checks wait for the incoming tab's transform too.
     */
    private static final String SWIPE_TARGET_MOVED = "!!document.querySelector('.pageSwipeTo')?.style.transform";

    @Test
    public void tabHistoryContextMenuRequiresAnotherNavigationEntry() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.capacitorPhoneTabSwitcherButton') && " +
                STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            TutorialTestHelper.dismissIfPending(view);
            evaluate(view, """
                (() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    const tab = store.getters.getPresentedTab;
                    window.tabHistoryOriginal = {
                        layout: store.getters.getCapacitorLayoutMode,
                        scale: store.getters.getUiScale,
                        state: { ...store.state.tabs, tabs: store.state.tabs.tabs.map(tab => ({ ...tab })) },
                        tabId: tab.id, route: tab.route, history: tab.history, historyIndex: tab.historyIndex
                    };
                    store.commit('setCapacitorLayoutMode', 'phone');
                    store.commit('setTabsState', {
                        ...store.state.tabs,
                        tabs: [tab, { ...tab, id: 'tab-history-neighbor', isUnloaded: true, loadState: 'unloaded' }]
                    });
                })()
                """);
            try {
                evaluate(view, "document.querySelector('.capacitorPhoneTabSwitcherButton').click()");
                await(view, "!!document.querySelector('.capacitorPhoneTabDialog')");
                for (int scale : new int[] {100, 95}) {
                    evaluate(view, STORE + ".commit('setUiScale', " + scale + ")");
                    await(view, "Math.abs(visualViewport.scale - " + scale / 100.0 + ") < 0.01");
                    for (int[] state : new int[][] {{1, 0}, {2, 1}, {2, 0}, {1, 0}}) {
                        evaluate(view, String.format("""
                            (() => {
                                const saved = window.tabHistoryOriginal;
                                const entry = saved.history[saved.historyIndex];
                                %s.commit('setTabNavigation', {
                                    tabId: saved.tabId, route: saved.route,
                                    history: Array.from({ length: %d }, () => entry), historyIndex: %d
                                });
                            })()
                            """, STORE, state[0], state[1]));
                        boolean visible = state[0] > 1;
                        assertEquals("Tab cards have no history button", "false",
                            evaluate(view, "!!document.querySelector('.capacitorPhoneTabHistoryButton')"));
                        if (state[0] == 1) {
                            evaluate(view, """
                                (() => {
                                    const neighbor = document.querySelector('.capacitorPhoneTabTarget[data-tab-id="tab-history-neighbor"]')
                                        .closest('.capacitorPhoneTabRow');
                                    window.tabHistoryCardHeight = neighbor.getBoundingClientRect().height;
                                    window.tabHistoryNeighborTitleHeight = neighbor.getBoundingClientRect().bottom -
                                        neighbor.querySelector('.capacitorTabPreview').getBoundingClientRect().bottom;
                                })()
                                """);
                        } else {
                            assertEquals("Cards stay equally tall without stretching the neighboring title area at " + scale + "%", "true",
                                evaluate(view, """
                                    (() => {
                                        const historyCard = document.querySelector('.capacitorPhoneTabTarget[data-tab-id="' +
                                            window.tabHistoryOriginal.tabId + '"]').closest('.capacitorPhoneTabRow');
                                        const neighborCard = document.querySelector('.capacitorPhoneTabTarget[data-tab-id="tab-history-neighbor"]')
                                            .closest('.capacitorPhoneTabRow');
                                        const history = historyCard.getBoundingClientRect();
                                        const neighbor = neighborCard.getBoundingClientRect();
                                        const preview = neighborCard.querySelector('.capacitorTabPreview').getBoundingClientRect();
                                        return Math.abs(history.height - window.tabHistoryCardHeight) < 0.5 &&
                                            Math.abs(history.top - neighbor.top) < 0.5 &&
                                            Math.abs(history.height - neighbor.height) < 0.5 &&
                                            Math.abs(neighbor.bottom - preview.bottom - window.tabHistoryNeighborTitleHeight) < 0.5 &&
                                            Math.abs(preview.height - historyCard.querySelector('.capacitorTabPreview').getBoundingClientRect().height) < 0.5;
                                    })()
                                    """));
                        }
                        evaluate(view, "document.querySelector('.capacitorPhoneTabTarget[data-tab-id=\"' + " +
                            "window.tabHistoryOriginal.tabId + '\"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
                        await(view, "!!document.querySelector('.capacitorTabActions')");
                        String historyAction = "[...document.querySelectorAll('.capacitorTabActions [role=menuitem]')]" +
                            ".find(button => button.textContent.trim() === document.querySelector('#app').__vue_app__.config.globalProperties.$t('Tab Organizer.Tab History'))";
                        assertEquals("History is available only with another navigation entry", "true",
                            evaluate(view, "!!(" + historyAction + ") === " + visible));
                        if (visible) {
                            clickText(view, ".capacitorTabActions button", "Tab Organizer.Tab History");
                            await(view, "document.querySelectorAll('.capacitorPhoneTabHistoryEntry').length === 2 && " +
                                "!document.querySelector('.capacitorTabActionsBackdrop')");
                            evaluate(view, "document.querySelector('.capacitorPhoneTabHeaderButton').click()");
                            await(view, "!!document.querySelector('.capacitorPhoneOpenTabs')");
                            assertEquals("Back restores focus to the current tab card", "true", evaluate(view,
                                "document.activeElement === document.querySelector('.capacitorPhoneTabTarget[aria-selected=\"true\"]')"));
                        } else {
                            evaluate(view, "document.querySelector('.capacitorTabActionsBackdrop [data-bottom-sheet-backdrop]').click()");
                            await(view, "!document.querySelector('.capacitorTabActionsBackdrop')");
                        }
                        evaluate(view, "document.querySelector('.capacitorPhoneTabTarget[data-tab-id=\"tab-history-neighbor\"]')" +
                            ".dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
                        await(view, "!!document.querySelector('.capacitorTabActions')");
                        assertEquals("Background tabs keep their existing history availability", "false",
                            evaluate(view, "!!(" + historyAction + ")"));
                        evaluate(view, "document.querySelector('.capacitorTabActionsBackdrop [data-bottom-sheet-backdrop]').click()");
                        await(view, "!document.querySelector('.capacitorTabActionsBackdrop')");
                    }
                }
            } finally {
                evaluate(view, "document.querySelector('.capacitorPhoneTabHeaderButton:last-of-type')?.click();" +
                    STORE + ".commit('setTabsState', window.tabHistoryOriginal.state);" +
                    STORE + ".commit('setTabNavigation', window.tabHistoryOriginal);" +
                    STORE + ".commit('setUiScale', window.tabHistoryOriginal.scale);" +
                    STORE + ".commit('setCapacitorLayoutMode', window.tabHistoryOriginal.layout)");
                assertEquals("The original navigation history is restored", "true", evaluate(view,
                    "(() => { const saved = window.tabHistoryOriginal; const tab = " + STORE +
                    ".getters.getTabById(saved.tabId); return tab.history.length === saved.history.length && " +
                    "tab.historyIndex === saved.historyIndex; })()"));
                evaluate(view, "delete window.tabHistoryOriginal; delete window.tabHistoryCardHeight; delete window.tabHistoryNeighborTitleHeight");
            }
        }
    }

    @Test
    public void nativeHeaderPreservesHistoryControlsInAutoLandscapeAndForcedTabletMode() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.topNav') && " + STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            TutorialTestHelper.dismissIfPending(view);
            evaluate(view, """
                (() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    const values = {
                        UiScale: 100, CapacitorLayoutMode: 'auto', HideSearchBar: false, HideHeaderLogo: false,
                        EnableDownloads: true, MoveDownloadsToAppHeader: true, MoveSettingsToAppHeader: true,
                        AlwaysShowMobileSearchBar: false
                    };
                    window.nativeHeaderOriginalSettings = Object.fromEntries(Object.keys(values).map(key => [key, store.getters['get' + key]]));
                    for (const [key, value] of Object.entries(values)) store.commit('set' + key, value);
                })()
                """);
            try {
                scenario.onActivity(activity -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE));
                await(view, "innerWidth >= 768 && innerHeight <= 600 && document.querySelector('.app').classList.contains('capacitorTabletLayout')");
                assertTabletHeaderHistoryControls(view, "Auto landscape");
                evaluate(view, STORE + ".commit('setCapacitorLayoutMode', 'phone')");
                await(view, "document.querySelector('.app').classList.contains('capacitorPhoneLayout')");
                assertEquals("Forced Phone mode uses the tab overview in landscape", "true", evaluate(view,
                    "document.querySelector('.topNav').classList.contains('phoneLayout') && " +
                    "document.querySelector('.capacitorPhoneTabSwitcherButton').getBoundingClientRect().width > 0"));
                scenario.onActivity(activity -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT));
                await(view, "innerWidth < 768 && innerWidth < innerHeight");
                evaluate(view, STORE + ".commit('setCapacitorLayoutMode', 'tablet')");
                await(view, "document.querySelector('.app').classList.contains('capacitorTabletLayout')");
                for (int scale : new int[] {100, 125}) {
                    evaluate(view, STORE + ".commit('setUiScale', " + scale + ")");
                    await(view, "Math.abs(visualViewport.scale - " + scale / 100.0 + ") < 0.01");
                    for (boolean pinned : new boolean[] {false, true}) {
                        evaluate(view, STORE + ".commit('setAlwaysShowMobileSearchBar', " + pinned + ")");
                        assertCompactTabletHeader(view, scale, pinned);
                        evaluate(view, "document.querySelector('.pinnedSearchTrigger, .navSearchButton').click()");
                        await(view, "document.activeElement === document.querySelector('.topNav .ft-input')");
                        assertEquals("Compact tablet search replaces the full header with balanced gutters", "true", evaluate(view, """
                            (() => {
                                const header = document.querySelector('.topNav').getBoundingClientRect();
                                const search = document.querySelector('.searchContainer').getBoundingClientRect();
                                return search.top >= header.top && search.bottom <= header.bottom &&
                                    Math.abs((search.left - header.left) - (header.right - search.right)) < 0.1 &&
                                    getComputedStyle(document.querySelector('.topNav .side')).display === 'none';
                            })()
                            """));
                        scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                        await(view, "!document.querySelector('.topNav').classList.contains('phoneSearchOpen')");
                        assertCompactTabletHeader(view, scale, pinned);
                        evaluate(view, "document.querySelector('.profileTrigger').click()");
                        // Downloads and Settings move into quick settings only when the header has no room for them.
                        await(view, "!!document.querySelector('.mobileSheet[open] .commandPaletteShortcut') && " +
                            "[['.downloadsButton', '.downloadsShortcut'], ['.settingsButton', '.allSettingsShortcut']]" +
                            ".every(([button, shortcut]) => [`.topNav ${button}`, shortcut].filter(selector =>" +
                            " document.querySelector(selector)?.getBoundingClientRect().width > 0).length === 1)");
                        scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                        await(view, "document.querySelector('.profileTrigger').getAttribute('aria-expanded') === 'false'");
                        await(view, "!document.querySelector('.mobileSheet[open]')");
                    }
                }
                evaluate(view, STORE + ".commit('setCapacitorLayoutMode', 'auto')");
                await(view, "document.querySelector('.app').classList.contains('capacitorPhoneLayout')");
                assertEquals("Auto portrait returns to the tab overview", "true", evaluate(view,
                    "document.querySelector('.topNav').classList.contains('phoneLayout') && " +
                    "document.querySelector('.capacitorPhoneTabSwitcherButton').getBoundingClientRect().width > 0"));
            } finally {
                evaluate(view, "for (const [key, value] of Object.entries(window.nativeHeaderOriginalSettings)) " +
                    STORE + ".commit('set' + key, value);" +
                    "delete window.nativeHeaderOriginalSettings");
                scenario.onActivity(activity -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));
            }
        }
    }

    private static void assertTabletHeaderHistoryControls(WebView view, String layout) throws Exception {
        assertEquals(layout + " retains navigation history controls beside the tablet tabs", "true", evaluate(view, """
            (() => {
                const header = document.querySelector('.topNav');
                return !header.classList.contains('phoneLayout') &&
                    header.querySelector('.navBackButton').getBoundingClientRect().width > 0 &&
                    header.querySelector('.navForwardButton').getBoundingClientRect().width > 0 &&
                    header.querySelector('.searchContainer').getBoundingClientRect().width > 0;
            })()
            """));
    }

    private static void assertCompactTabletHeader(WebView view, int scale, boolean pinned) throws Exception {
        assertEquals("Forced Tablet keeps compact history and search controls at " + scale + "% with pinned search " + pinned,
            "true", evaluate(view, """
                (() => {
                    const header = document.querySelector('.topNav');
                    const bounds = header.getBoundingClientRect();
                    const arrows = [...header.querySelectorAll('.navBackButton button, .navForwardButton button')];
                    const search = header.querySelector('.pinnedSearchTrigger, .navSearchButton');
                    const controls = [...header.querySelectorAll('button, .logo')].map(element => element.getBoundingClientRect())
                        .filter(rect => rect.width > 0 && rect.height > 0);
                    return header.classList.contains('phoneLayout') && arrows.length === 2 && arrows.every(arrow => {
                        const rect = arrow.getBoundingClientRect();
                        return rect.width >= 48 && rect.height >= 48;
                    }) && search?.getBoundingClientRect().width >= 48 &&
                        header.querySelector('.searchContainer').getBoundingClientRect().width === 0 &&
                        header.querySelector('.capacitorPhoneTabSwitcherButton').getBoundingClientRect().width === 0 &&
                        controls.every((rect, index) => rect.left >= bounds.left && rect.right <= bounds.right + 0.1 &&
                            rect.top >= bounds.top && rect.bottom <= bounds.bottom + 0.1 &&
                            controls.slice(index + 1).every(other => rect.right <= other.left + 0.1 || other.right <= rect.left + 0.1));
                })()
                """));
    }

    @Test
    public void brandHeaderReplacesItsRowWithSearchAndKeepsHistoryInTheTabOverview() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.capacitorPhoneTabSwitcherButton') && " +
                STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            TutorialTestHelper.dismissIfPending(view);
            evaluate(view, """
                (() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    const keys = ['UiScale', 'CapacitorLayoutMode', 'HideHeaderLogo', 'HideSearchBar',
                        'MoveDownloadsToAppHeader', 'MoveSettingsToAppHeader', 'EnableSearchSuggestions', 'AlwaysShowMobileSearchBar'];
                    window.mobileHeaderSettings = Object.fromEntries(keys.map(key => [key, store.getters['get' + key]]));
                    window.mobileHeaderSearchHistory = [...store.getters.getSearchHistoryEntries];
                    store.commit('setCapacitorLayoutMode', 'phone');
                    for (const key of keys.slice(2)) store.commit('set' + key, false);
                    store.commit('setSearchHistoryEntries', [{ _id: 'header test', lastUpdatedAt: Date.now() }]);
                })()
                """);
            try {
                for (int scale : new int[] {100, 125}) {
                    evaluate(view, STORE + ".commit('setUiScale', " + scale + ")");
                    await(view, "document.querySelector('.topNav').classList.contains('phoneLayout')");
                    // At 125% the header has room for the logo but not its name.
                    assertEquals("The brand replaces desktop navigation at scale " + scale, "true", evaluate(view, """
                        (() => {
                            const header = document.querySelector('.topNav');
                            return getComputedStyle(header.querySelector('.navBackButton')).display === 'none' &&
                                getComputedStyle(header.querySelector('.navForwardButton')).display === 'none' &&
                                header.querySelector('.logoIcon').getBoundingClientRect().width > 0 &&
                                (%d > 100 || header.querySelector('.logoText').getBoundingClientRect().width > 40);
                        })()
                        """.formatted(scale)));
                    evaluate(view, "window.mobileHeaderHistoryIndex = " + STORE + ".getters.getActiveTab.historyIndex;" +
                        "document.querySelector('.navSearchButton').click()");
                    await(view, "document.activeElement === document.querySelector('.topNav .ft-input')");
                    evaluate(view, "(() => { const input = document.querySelector('.topNav .ft-input');" +
                        "input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); })()");
                    await(view, "document.querySelector('.topNav .list')?.textContent.includes('header test')");
                    assertEquals("Suggestions span the entire search bar at scale " + scale, "true", evaluate(view, """
                        (() => {
                            const search = document.querySelector('.searchContainer').getBoundingClientRect();
                            const list = document.querySelector('.topNav .list').getBoundingClientRect();
                            return Math.abs(search.left - list.left) < 0.1 &&
                                Math.abs(search.right - list.right) < 0.1 &&
                                Math.abs(search.bottom - list.top) < 0.1;
                        })()
                        """));
                    assertEquals("Search stays in the header with equal gutters", "true", evaluate(view, """
                        (() => {
                            const header = document.querySelector('.topNav').getBoundingClientRect();
                            const search = document.querySelector('.searchContainer').getBoundingClientRect();
                            return search.top >= header.top && search.bottom <= header.bottom &&
                                Math.abs((search.left - header.left) - (header.right - search.right)) < 0.1;
                        })()
                        """));
                    scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                    await(view, "!document.querySelector('.topNav').classList.contains('phoneSearchOpen')");
                    assertEquals("Android Back closes search before navigating", "true", evaluate(view,
                        STORE + ".getters.getActiveTab.historyIndex === window.mobileHeaderHistoryIndex"));
                }
                evaluate(view, STORE + ".commit('setUiScale', 100);" + STORE + ".dispatch('showSettingsWindow')");
                await(view, "!!document.querySelector('.settingsMenu [data-section=\"appearance\"]')");
                evaluate(view, "document.querySelector('.settingsMenu [data-section=\"appearance\"]').click()");
                await(view, "!!document.querySelector('.settingsWindow [data-settings-tab=\"navigation\"]')");
                evaluate(view, "document.querySelector('.settingsWindow [data-settings-tab=\"navigation\"]').click()");
                await(view, "!!document.querySelector('[data-setting-key=\"alwaysShowMobileSearchBar\"] .switch-label')");
                evaluate(view, "document.querySelector('[data-setting-key=\"alwaysShowMobileSearchBar\"] .switch-label').click()");
                await(view, STORE + ".getters.getAlwaysShowMobileSearchBar === true");
                evaluate(view, STORE + ".dispatch('hideSettingsWindow')");
                await(view, "!document.querySelector('.settingsWindow')");
                for (int scale : new int[] {100, 125}) {
                    evaluate(view, STORE + ".commit('setUiScale', " + scale + ")");
                    await(view, "!!document.querySelector('.pinnedSearchTrigger')");
                    assertEquals("The visible search pill leaves tabs accessible at scale " + scale, "true", evaluate(view, """
                        (() => {
                            const pill = document.querySelector('.pinnedSearchTrigger').getBoundingClientRect();
                            const tabs = document.querySelector('.capacitorPhoneTabSwitcherButton').getBoundingClientRect();
                            return pill.width >= 48 && pill.height >= 48 && pill.left >= 0 && pill.right <= tabs.left;
                        })()
                        """));
                    evaluate(view, "document.querySelector('.pinnedSearchTrigger').click()");
                    await(view, "document.activeElement === document.querySelector('.topNav .ft-input')");
                    scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                    await(view, "!!document.querySelector('.pinnedSearchTrigger') && " +
                        "!document.querySelector('.topNav').classList.contains('phoneSearchOpen')");
                }
                scenario.onActivity(activity -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE));
                await(view, "innerWidth > innerHeight && !!document.querySelector('.pinnedSearchTrigger')");
                evaluate(view, "document.querySelector('.pinnedSearchTrigger').click()");
                await(view, "document.activeElement === document.querySelector('.topNav .ft-input')");
                scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, "!!document.querySelector('.pinnedSearchTrigger')");
                scenario.onActivity(activity -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT));
                await(view, "innerWidth < innerHeight");
                evaluate(view, STORE + ".commit('setAlwaysShowMobileSearchBar', false);" + STORE + ".commit('setUiScale', 100);" +
                    "document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/history')");
                await(view, "location.hash.includes('/history')");
                evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/userplaylists')");
                await(view, "location.hash.includes('/userplaylists')");
                openPhoneTabHistory(view);
                await(view, "!!document.querySelector('.capacitorPhoneTabHistoryEntry[aria-current=\"page\"]')");
                evaluate(view, "window.dispatchEvent(new CustomEvent('opentubex:focus-search'))");
                await(view, "document.querySelector('.topNav').classList.contains('phoneSearchOpen')");
                evaluate(view, "window.mobileHeaderHistoryIndex = " + STORE + ".getters.getActiveTab.historyIndex");
                scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, "!!document.querySelector('.capacitorPhoneOpenTabs')");
                assertEquals("Android Back returns from foreground history before closing background search", "true", evaluate(view,
                    "document.querySelector('.topNav').classList.contains('phoneSearchOpen')"));
                evaluate(view, "document.querySelector('.capacitorPhoneTabTarget[aria-selected=\"true\"]')" +
                    ".dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
                String closeTabsAction = "[...document.querySelectorAll('.capacitorTabActions [role=menuitem]')]" +
                    ".find(button => button.textContent.trim() === document.querySelector('#app').__vue_app__.config.globalProperties.$t('Context Menu.Close Tabs'))";
                await(view, "!!(" + closeTabsAction + ")");
                clickText(view, ".capacitorTabActions button", "Context Menu.Close Tabs");
                await(view, "!!document.querySelector('.capacitorTabActions .submenuBack') && " +
                    "document.querySelector('.capacitorTabActions').contains(document.activeElement)");
                scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, "!!(" + closeTabsAction + ")");
                assertEquals("Android Back closes only the nested tab-actions submenu", "true", evaluate(view,
                    "!!document.querySelector('.capacitorPhoneTabDialog') && document.querySelector('.topNav').classList.contains('phoneSearchOpen')"));
                scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, "!document.querySelector('.capacitorTabActionsBackdrop')");
                scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, "!document.querySelector('.capacitorPhoneTabDialog')");
                assertEquals("Android Back closes the foreground tab overview before background search", "true", evaluate(view,
                    "document.querySelector('.topNav').classList.contains('phoneSearchOpen')"));
                scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, "!document.querySelector('.topNav').classList.contains('phoneSearchOpen')");
                assertEquals("Closing the layered header UI does not navigate the tab", "true", evaluate(view,
                    STORE + ".getters.getActiveTab.historyIndex === window.mobileHeaderHistoryIndex"));
                openPhoneTabHistory(view);
                await(view, "!!document.querySelector('.capacitorPhoneTabHistoryEntry')");
                evaluate(view, "document.querySelector('.capacitorPhoneTabHistoryEntry').click()");
                await(view, STORE + ".getters.getActiveTab.historyIndex === 0 && !document.querySelector('.capacitorPhoneTabDialog')");
                openPhoneTabHistory(view);
                await(view, "!!document.querySelector('.capacitorPhoneTabHistoryEntry:last-child')");
                evaluate(view, "document.querySelector('.capacitorPhoneTabHistoryEntry:last-child').click()");
                await(view, "location.hash.includes('/userplaylists') && !document.querySelector('.capacitorPhoneTabDialog')");
                scenario.onActivity(activity -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE));
                await(view, "innerWidth > innerHeight");
                evaluate(view, "document.querySelector('.navSearchButton').click()");
                await(view, "document.querySelector('.topNav').classList.contains('phoneSearchOpen')");
                assertEquals("Landscape search also replaces the header row", "true", evaluate(view,
                    "getComputedStyle(document.querySelector('.topNav .profiles')).display === 'none'"));
            } finally {
                evaluate(view, "document.querySelector('.closeMobileSearch')?.click();" +
                    STORE + ".dispatch('hideSettingsWindow');" +
                    "for (const [key, value] of Object.entries(window.mobileHeaderSettings)) " + STORE + ".commit('set' + key, value);" +
                    "window.mobileHeaderSettingsRestored = false;" +
                    STORE + ".dispatch('updateAlwaysShowMobileSearchBar', window.mobileHeaderSettings.AlwaysShowMobileSearchBar)" +
                    ".then(() => { window.mobileHeaderSettingsRestored = true });" +
                    STORE + ".commit('setSearchHistoryEntries', window.mobileHeaderSearchHistory);" +
                    "delete window.mobileHeaderSearchHistory; delete window.mobileHeaderSettings; delete window.mobileHeaderHistoryIndex");
                await(view, "window.mobileHeaderSettingsRestored === true");
                evaluate(view, "delete window.mobileHeaderSettingsRestored");
                scenario.onActivity(activity -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));
            }
        }
    }

    @Test
    public void loadingDotAppearsInPhoneOrganizerAndTabletTabs() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.capacitorPhoneTabSwitcherButton') && " +
                STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            TutorialTestHelper.dismissIfPending(view);
            evaluate(view, "window.loadingDotOriginalLayout = " + STORE + ".getters.getCapacitorLayoutMode");
            try {
                for (String layout : new String[] {"phone", "tablet"}) {
                    evaluate(view, STORE + ".commit('setCapacitorLayoutMode', '" + layout + "')");
                    if (layout.equals("phone")) {
                        evaluate(view, "document.querySelector('.capacitorPhoneTabSwitcherButton').click()");
                    }
                    String row = layout.equals("phone") ? ".capacitorPhoneTabRow" : ".capacitorTabletTab";
                    await(view, "!!document.querySelector('" + row + "')");
                    evaluate(view, """
                        (() => {
                            const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                            window.loadingDotOriginalState = { ...store.state.tabs, tabs: store.state.tabs.tabs.map(tab => ({ ...tab })) };
                            store.commit('setTabsState', {
                                ...store.state.tabs,
                                tabs: store.state.tabs.tabs.map((tab, index) => index === 0 ? { ...tab, isLoading: true } : tab)
                            });
                        })();
                        """);
                    await(view, "!!document.querySelector('" + row + " .tabLoadingDot')");
                    assertEquals("Loading dot follows the motion preference in " + layout + " layout", "true",
                        evaluate(view, "(() => { const dot = document.querySelector('" + row +
                            " .tabLoadingDot'); const style = getComputedStyle(dot);" +
                            "const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches || " +
                            "document.documentElement.getAttribute('data-reduced-motion') === 'reduce';" +
                            "return style.display !== 'none' && style.width === '6px' && " +
                            "(reducedMotion ? style.animationName === 'none' : style.animationName !== 'none'); })()"));
                    evaluate(view, STORE + ".commit('setTabsState', window.loadingDotOriginalState)");
                    await(view, "!document.querySelector('" + row + " .tabLoadingDot')");
                    if (layout.equals("phone")) {
                        evaluate(view, "document.querySelector('.capacitorPhoneTabHeaderButton:last-of-type').click()");
                    }
                }
            } finally {
                evaluate(view, "if (window.loadingDotOriginalState) " + STORE +
                    ".commit('setTabsState', window.loadingDotOriginalState);" +
                    STORE + ".commit('setCapacitorLayoutMode', window.loadingDotOriginalLayout);" +
                    "delete window.loadingDotOriginalState; delete window.loadingDotOriginalLayout");
            }
        }
    }

    @Test
    public void fastAppBarSwipeAnimatesTheIncomingTabBeforeSelectionChanges() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.capacitorTabletNewTab') && " +
                STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            TutorialTestHelper.dismissIfPending(view);
            // New tabs would change the neighbors and starting state of later tests.
            evaluate(view, "window.pageSwipeOriginalTabs = { ..." + STORE + ".state.tabs, tabs: " + STORE + ".state.tabs.tabs.map(tab => ({ ...tab })) }");
            try {
                evaluate(view, "window.pageSwipeFirstId = " + STORE + ".getters.getActiveTabId;" +
                    "document.querySelector('.capacitorTabletNewTab').click()");
                await(view, STORE + ".getters.getActiveTab?.loadState === 'loaded' && " +
                    STORE + ".getters.getActiveTabId !== window.pageSwipeFirstId");
                assertEquals("The loaded neighboring page is rendered behind the current page", "true",
                    evaluate(view, "(() => { const neighbor = document.querySelector('.tabContent[data-tab-id=\"' + window.pageSwipeFirstId + '\"]');" +
                        "const viewport = document.querySelector('.app > .routerView').getBoundingClientRect();" +
                        "const rect = neighbor.getBoundingClientRect();" +
                        "return getComputedStyle(neighbor).display !== 'none' && rect.width === viewport.width &&" +
                        "rect.left === viewport.left && neighbor.classList.contains('pageSwipePrewarm') && neighbor.getAttribute('aria-hidden') === 'true'; })()"));
                evaluate(view, "window.pageSwipeOriginalAnimationSpeed = " + STORE + ".getters.getAnimationSpeed;" +
                    STORE + ".commit('setAnimationSpeed', 25)");
                try {
                    evaluate(view, """
                    window.pageSwipeAnimations = new Set();
                    window.pageSwipeObserverFrame = 0;
                    const recordPageSwipeAnimations = () => {
                        for (const [selector, role] of [['.pageSwipeFrom', 'from'], ['.pageSwipeTo', 'to']]) {
                            const element = document.querySelector(selector);
                            if (element?.getAnimations().some(animation =>
                                animation.playState === 'running' &&
                                animation.effect?.getKeyframes().some(frame => frame.transform))) {
                                window.pageSwipeAnimations.add('transform:' + role);
                            }
                        }
                        window.pageSwipeObserverFrame = requestAnimationFrame(recordPageSwipeAnimations);
                    };
                    window.pageSwipeObserverFrame = requestAnimationFrame(recordPageSwipeAnimations);
                    """);

                    float x = emptyHeaderSwipeX(view);
                    float y = Float.parseFloat(evaluate(view, "(() => { const r = document.querySelector('.topNav').getBoundingClientRect(); return (r.top + r.bottom) / 2 })()"));
                    float scale = view.getWidth() / Float.parseFloat(evaluate(view, "window.innerWidth"));
                    long downTime = SystemClock.uptimeMillis();
                    // A fast release is measured from event times, so keep them a frame
                    // apart even when the main thread stalls between injections.
                    touchDownAndMove(view, downTime, downTime + 16, x * scale, (x + 80) * scale, y * scale);
                    touch(view, downTime, downTime + 32, MotionEvent.ACTION_UP, (x + 80) * scale, y * scale);
                    await(view, STORE + ".getters.getActiveTabId === window.pageSwipeFirstId && " +
                        "!document.querySelector('.pageSwipeTo')");
                    assertEquals("A fast release animates both pages before selecting the neighboring tab", "true",
                        evaluate(view, "window.pageSwipeAnimations.has('transform:from') && " +
                            "window.pageSwipeAnimations.has('transform:to')"));

                    evaluate(view, "window.pageSwipeAnimations.clear()");
                    downTime = SystemClock.uptimeMillis();
                    touchDownAndMove(view, downTime, x * scale, (x - 80) * scale, y * scale);
                    await(view, "!!document.querySelector('.pageSwipeTo')");
                    touch(view, downTime, MotionEvent.ACTION_CANCEL, (x - 80) * scale, y * scale);
                    await(view, "!document.querySelector('.pageSwipeTo')");
                    assertEquals("A cancelled drag animates back to the original tab", "true",
                        evaluate(view, "window.pageSwipeAnimations.has('transform:from') && " +
                            "window.pageSwipeAnimations.has('transform:to') && " +
                            STORE + ".getters.getActiveTabId === window.pageSwipeFirstId"));
                } finally {
                    evaluate(view, "cancelAnimationFrame(window.pageSwipeObserverFrame);" +
                        "delete window.pageSwipeObserverFrame; delete window.pageSwipeAnimations;" +
                        STORE + ".commit('setAnimationSpeed', window.pageSwipeOriginalAnimationSpeed);" +
                        "delete window.pageSwipeOriginalAnimationSpeed");
                }
            } finally {
                evaluate(view, STORE + ".commit('setTabsState', window.pageSwipeOriginalTabs); delete window.pageSwipeOriginalTabs");
            }
        }
    }

    @Test
    public void draggingEmptyAppBarSlidesBetweenLoadedTabs() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.capacitorTabletNewTab') && " +
                STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            TutorialTestHelper.dismissIfPending(view);
            // New tabs would change the neighbors and starting state of later tests.
            evaluate(view, "window.pageSwipeOriginalTabs = { ..." + STORE + ".state.tabs, tabs: " + STORE + ".state.tabs.tabs.map(tab => ({ ...tab })) }");
            try {
                evaluate(view, "window.pageSwipeFirstId = " + STORE + ".getters.getActiveTabId;" +
                    "document.querySelector('.capacitorTabletNewTab').click()");
                await(view, STORE + ".getters.getTabs.length >= 2 && " +
                    STORE + ".getters.getActiveTab?.loadState === 'loaded' && " +
                    STORE + ".getters.getActiveTabId === " + STORE + ".getters.getPresentedTabId && " +
                    STORE + ".getters.getActiveTabId !== window.pageSwipeFirstId");
                evaluate(view, "window.pageSwipeSecondId = " + STORE + ".getters.getActiveTabId");

                float x = emptyHeaderSwipeX(view);
                float y = Float.parseFloat(evaluate(view, "(() => { const r = document.querySelector('.topNav').getBoundingClientRect(); return (r.top + r.bottom) / 2 })()"));
                float scale = view.getWidth() / Float.parseFloat(evaluate(view, "window.innerWidth"));
                float distance = Math.min(150, (view.getWidth() / scale) - x - 20);
                assertTrue("App bar has enough empty space for a swipe", distance > 80);
                evaluate(view, "document.querySelector('.app > .routerView').style.direction = 'rtl'");
                long downTime = SystemClock.uptimeMillis();
                touchDownAndMove(view, downTime, x * scale, (x + distance / 2) * scale, y * scale);
                await(view, SWIPE_TARGET_MOVED + " && " +
                    STORE + ".getters.getPresentedTabId !== window.pageSwipeFirstId");
                assertEquals("The neighboring page stays flush with the moving page", "true",
                    evaluate(view, "Math.abs(document.querySelector('.pageSwipeTo').getBoundingClientRect().right - document.querySelector('.pageSwipeFrom').getBoundingClientRect().left) <= 1"));
                touch(view, downTime, MotionEvent.ACTION_MOVE, (x + distance) * scale, y * scale);
                touch(view, downTime, MotionEvent.ACTION_UP, (x + distance) * scale, y * scale);
                await(view, STORE + ".getters.getPresentedTabId === window.pageSwipeFirstId && " +
                    STORE + ".getters.getActiveTabId === window.pageSwipeFirstId && " +
                    "!document.querySelector('.pageSwipeTo')");
                // Start near the empty space's right end, as header buttons can leave little room left of its middle
                float leftX = emptyHeaderSwipeX(view, 0.9f);
                float leftDistance = Math.min(150, leftX - 20);
                assertTrue("App bar has enough empty space in both directions", leftDistance > 80);
                downTime = SystemClock.uptimeMillis();
                touchDownAndMove(view, downTime, leftX * scale, (leftX - leftDistance) * scale, y * scale);
                touch(view, downTime, MotionEvent.ACTION_UP, (leftX - leftDistance) * scale, y * scale);
                await(view, STORE + ".getters.getPresentedTabId === window.pageSwipeSecondId && " +
                    STORE + ".getters.getActiveTabId === window.pageSwipeSecondId && " +
                    "!document.querySelector('.pageSwipeTo')");

                evaluate(view, "document.querySelector('.capacitorTabletNewTab').click()");
                await(view, STORE + ".getters.getActiveTab?.loadState === 'loaded' && " +
                    STORE + ".getters.getActiveTabId === " + STORE + ".getters.getPresentedTabId && " +
                    STORE + ".getters.getActiveTabId !== window.pageSwipeFirstId && " +
                    STORE + ".getters.getActiveTabId !== window.pageSwipeSecondId");
                evaluate(view, "window.pageSwipeThirdId = " + STORE + ".getters.getActiveTabId");
                evaluate(view, "document.querySelector('.capacitorTabletTabTarget[data-tab-id=\"' + " +
                    "window.pageSwipeSecondId + '\"]').click()");
                await(view, STORE + ".getters.getPresentedTabId === window.pageSwipeSecondId && " +
                    STORE + ".getters.getActiveTabId === window.pageSwipeSecondId && " +
                    "!!document.querySelector('.pageSwipePrewarm[data-tab-id=\"' + window.pageSwipeThirdId + '\"]')");
                downTime = SystemClock.uptimeMillis();
                touchDownAndMove(view, downTime, x * scale, (x + distance / 2) * scale, y * scale);
                await(view, SWIPE_TARGET_MOVED + " && " +
                    "document.querySelector('.pageSwipeTo').dataset.tabId === String(window.pageSwipeFirstId)");
                assertEquals("The previous tab paints above the other prewarmed tab", "true",
                    evaluate(view, """
                        (() => {
                            const target = document.querySelector('.pageSwipeTo');
                            const other = [...document.querySelectorAll('.pageSwipePrewarm')]
                                .find(page => page !== target);
                            const rect = target.getBoundingClientRect();
                            const inert = [target.inert, other.inert];
                            target.inert = false;
                            other.inert = false;
                            other.style.pointerEvents = 'auto';
                            try {
                                return document.elementFromPoint(rect.right - 30, rect.top + 30)
                                    ?.closest('.tabContent') === target;
                            } finally {
                                [target.inert, other.inert] = inert;
                                other.style.pointerEvents = '';
                            }
                        })()
                        """));
                touch(view, downTime, MotionEvent.ACTION_CANCEL, (x + distance / 2) * scale, y * scale);
                await(view, "!document.querySelector('.pageSwipeTo')");
            } finally {
                evaluate(view, STORE + ".commit('setTabsState', window.pageSwipeOriginalTabs); delete window.pageSwipeOriginalTabs");
            }
        }
    }

    private static float emptyHeaderSwipeX(WebView view) throws Exception {
        return emptyHeaderSwipeX(view, 0.5f);
    }

    /** @param position where to start in the empty header space, from 0 at its left end to 1 at its right end */
    private static float emptyHeaderSwipeX(WebView view, float position) throws Exception {
        float x = Float.parseFloat(evaluate(view, """
            ((position) => {
                const header = document.querySelector('.topNav');
                const bounds = header.getBoundingClientRect();
                const left = header.querySelector('.logo')?.getBoundingClientRect().right ?? bounds.left;
                const right = header.querySelector('.profiles').getBoundingClientRect().left;
                const x = left + (right - left) * position;
                const target = document.elementFromPoint(x, (bounds.top + bounds.bottom) / 2);
                return right > left && target && header.contains(target) &&
                    !target.closest('button, a, input, textarea, select, [role="button"], .searchContainer') ? x : -1;
            })(%s)
            """.formatted(position)));
        assertTrue("The swipe starts in visible empty header space", x >= 0);
        return x;
    }

    private static void touch(WebView view, long downTime, int action, float x, float y) {
        touch(view, downTime, SystemClock.uptimeMillis(), action, x, y);
    }

    private static void touch(WebView view, long downTime, long eventTime, int action, float x, float y) {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> dispatchTouch(view, downTime, eventTime, action, x, y));
    }

    private static void touchDownAndMove(WebView view, long downTime, float x, float moveX, float y) {
        touchDownAndMove(view, downTime, SystemClock.uptimeMillis(), x, moveX, y);
    }

    /**
     * The WebView's long-press timeout runs on the main thread. On a starved emulator it
     * can run between separately posted down and move injections, and the long press
     * then cancels the touch sequence. Dispatching both in one task moves the touch past
     * the slop, as a finger does, before the timeout can run.
     */
    private static void touchDownAndMove(WebView view, long downTime, long moveTime, float x, float moveX, float y) {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            dispatchTouch(view, downTime, downTime, MotionEvent.ACTION_DOWN, x, y);
            dispatchTouch(view, downTime, moveTime, MotionEvent.ACTION_MOVE, moveX, y);
        });
    }

    private static void dispatchTouch(WebView view, long downTime, long eventTime, int action, float x, float y) {
        MotionEvent.PointerProperties properties = new MotionEvent.PointerProperties();
        properties.id = 0;
        properties.toolType = MotionEvent.TOOL_TYPE_FINGER;
        MotionEvent.PointerCoords coordinates = new MotionEvent.PointerCoords();
        coordinates.x = x;
        coordinates.y = y;
        coordinates.pressure = 1;
        coordinates.size = 1;
        MotionEvent event = MotionEvent.obtain(downTime, eventTime, action,
            1, new MotionEvent.PointerProperties[] {properties},
            new MotionEvent.PointerCoords[] {coordinates}, 0, 0, 1, 1, 0, 0,
            InputDevice.SOURCE_TOUCHSCREEN, 0);
        view.dispatchTouchEvent(event);
        event.recycle();
    }

    @Test
    public void bulkCloseClampsPhoneAndTabletScrollbars() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.profileTrigger')");
            TutorialTestHelper.dismissIfPending(view);
            assertEquals("Run in a fresh temporary app profile", "true", evaluate(view, String.format("""
                %s.getters.getTabs.length === 1 && !%s.getters.getTabs[0].isPinned &&
                %s.getters.getTabs[0].route.path === '/' + %s.getters.getLandingPage &&
                %s.getters.getClosedTabs.length === 0
                """, STORE, STORE, STORE, STORE, STORE)));
            evaluate(view, String.format("""
                window.mobileTabsSaved = {
                    scale: %s.getters.getUiScale,
                    layout: %s.getters.getCapacitorLayoutMode,
                    scrollbars: %s.getters.getAlwaysShowScrollbars
                };
                %s.commit('setAlwaysShowScrollbars', true);
                """, STORE, STORE, STORE, STORE));
            try {
                for (String layout : new String[] {"phone", "tablet"}) {
                    for (int scale : new int[] {100, 95}) {
                        for (String closeMode : new String[] {"selected", "Before", "After", "Other", "search"}) {
                            // Searching filters only the phone switcher
                            if (closeMode.equals("search") && !layout.equals("phone")) continue;
                            evaluate(view, STORE + ".commit('setCapacitorLayoutMode', '" + layout + "');" +
                                STORE + ".commit('setUiScale', " + scale + ")");
                            String prefix = layout.equals("phone") ? "capacitorPhone" : "capacitorTablet";
                            String row = "." + prefix + (layout.equals("phone") ? "TabRow" : "Tab");
                            String viewport = layout.equals("phone")
                                ? "#capacitor-phone-open-tabs-panel" : ".capacitorTabletTabsViewport";
                            String content = layout.equals("phone") ? ".capacitorPhoneOpenTabs" : ".capacitorTabletTabs";
                            String component = layout.equals("phone") ? ".capacitorPhoneTabSwitcher" : ".capacitorTabletTabBar";
                            await(view, "!!document.querySelector('" + component + "')");
                            evaluate(view, """
                                window.mobileTabsSeeded = false;
                                (async () => {
                                    const app = document.querySelector('#app').__vue_app__.config.globalProperties;

                                    for (let i = 0; i < 16; i++) {
                                        const count = app.$store.getters.getTabs.length;
                                        document.querySelector('.capacitorTabletNewTab').click();
                                        while (app.$store.getters.getTabs.length === count ||
                                            app.$store.getters.getActiveTabId !== app.$store.getters.getPresentedTabId ||
                                            app.$store.getters.getActiveTab.loadState !== 'loaded') {
                                            await new Promise(resolve => setTimeout(resolve, 20));
                                        }
                                    }
                                    window.mobileTabsOriginalIds = app.$store.getters.getTabs.map(tab => tab.id);
                                    window.mobileTabsSeeded = true;
                                })();
                                """);
                            await(view, "window.mobileTabsSeeded === true");
                            if (layout.equals("phone")) {
                                evaluate(view, "document.querySelector('.capacitorPhoneTabSwitcherButton').click()");
                            }
                            await(view, "document.querySelectorAll('" + row + "').length >= 17");
                            if (closeMode.equals("selected")) {
                                evaluate(view, "document.querySelector('" + row + "').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))");
                                await(view, "!!document.querySelector('.capacitorTabActions')");
                                clickText(view, ".capacitorTabActions button", "Context Menu.Select Tab");
                                await(view, "!!document.querySelector('" + row + " input[type=checkbox]')");
                                await(view, "document.activeElement === document.querySelector('" + row + " [data-tab-id]')");
                                evaluate(view, String.format("""
                                    document.querySelectorAll('%s input[type=checkbox]').forEach(input => {
                                        if (!input.checked) input.click();
                                    });
                                    """, row));
                            }
                            String axis = layout.equals("phone") ? "Top" : "Left";
                            String dimension = layout.equals("phone") ? "Height" : "Width";
                            evaluate(view, "document.querySelector('" + viewport + "').scroll" + axis +
                                " = document.querySelector('" + viewport + "').scroll" + dimension);
                            await(view, "document.querySelector('" + viewport + "').scroll" + axis + " > 20");
                            if (closeMode.equals("search")) {
                                evaluate(view, "[...document.querySelectorAll('.capacitorPhoneTabHeader button')].find(button => button.title === document.querySelector('#app').__vue_app__.config.globalProperties.$t('Tab Organizer.Search Label')).click()");
                                await(view, "!!document.querySelector('.capacitorPhoneTabSearch input')");
                                evaluate(view, """
                                    (() => {
                                        const input = document.querySelector('.capacitorPhoneTabSearch input');
                                        input.value = 'no open tab matches this';
                                        input.dispatchEvent(new Event('input', { bubbles: true }));
                                    })()
                                    """);
                                await(view, "document.querySelectorAll('" + row + "').length === 0 && !!document.querySelector('.capacitorPhoneTabEmpty')");
                            } else if (closeMode.equals("selected")) {
                                evaluate(view, String.format("""
                                    (() => {
                                        const app = document.querySelector('#app').__vue_app__.config.globalProperties;
                                        const count = document.querySelectorAll('%s input[type=checkbox]:checked').length;
                                        const label = app.$t('Context Menu.Close Multiple Tabs', { count }, count);
                                        // Phones show an icon-only floating button with the label as its name.
                                        [...document.querySelectorAll('.capacitorTabSelectionControls button, .capacitorTabSelectionFab')]
                                            .find(button => (button.getAttribute('aria-label') ?? button.textContent.trim()) === label).click();
                                    })()
                                    """, row));
                            } else {
                                String target = closeMode.equals("Before") ? ".at(-1)" : "[0]";
                                evaluate(view, "[...document.querySelectorAll('" + row + "')]" + target +
                                    ".dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))");
                                await(view, "!!document.querySelector('.capacitorTabActions')");
                                clickText(view, ".capacitorTabActions button", "Context Menu.Close Tabs");
                                await(view, "!!document.querySelector('.capacitorTabActionHeader button')");
                                clickText(view, ".capacitorTabActions button", closeMode.equals("Other")
                                    ? "Context Menu.Close Other Tabs" : "Context Menu.Close Tabs " + closeMode);
                            }
                            if (!closeMode.equals("search")) {
                                // Closing 5 or more tabs asks first, above the switcher on phones
                                await(view, "!!document.querySelector('.prompt:has(.capacitorTabsPrompt) button')");
                                evaluate(view, "document.querySelector('.prompt:has(.capacitorTabsPrompt) button').click()");
                                await(view, "document.querySelectorAll('" + row + "').length === 1");
                            }
                            await(view, "!document.querySelector('.capacitorTabSelectionControls, .capacitorTabSelectionFloating')");
                            if (closeMode.equals("selected")) {
                                assertEquals("Every selected tab was removed, leaving the landing page", "true",
                                    evaluate(view, "!window.mobileTabsOriginalIds.includes(" + STORE + ".getters.getTabs[0].id)"));
                            }
                            String scrollbar = layout.equals("phone") ? ".os-scrollbar-vertical" : ".os-scrollbar-horizontal";
                            await(view, String.format("""
                                (() => {
                                    const viewport = document.querySelector('%s');
                                    const content = viewport.querySelector('%s');
                                    const bar = viewport.querySelector('%s');
                                    return viewport.scroll%s <= 1 && content.getBoundingClientRect().%s <= viewport.client%s + 1 &&
                                        bar.classList.contains('os-scrollbar-unusable');
                                })()
                                """, viewport, content, scrollbar, axis,
                                    dimension.toLowerCase(), dimension));
                            if (layout.equals("phone")) {
                                evaluate(view, "[...document.querySelectorAll('.capacitorPhoneTabHeader button')].find(button => button.title === document.querySelector('#app').__vue_app__.config.globalProperties.$t('Close')).click()");
                                await(view, "!document.querySelector('.capacitorPhoneTabDialog')");
                            }
                            if (closeMode.equals("search")) {
                                evaluate(view, """
                                    window.mobileTabsReset = false;
                                    (async () => {
                                        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                                        for (const tab of store.getters.getTabs.slice(1)) await store.dispatch('closeTab', tab.id);
                                        window.mobileTabsReset = true;
                                    })();
                                    """);
                                await(view, "window.mobileTabsReset === true && " + STORE + ".getters.getTabs.length === 1");
                            }
                        }
                    }
                }
            } finally {
                evaluate(view, String.format("""
                    %s.commit('setUiScale', window.mobileTabsSaved.scale);
                    %s.commit('setCapacitorLayoutMode', window.mobileTabsSaved.layout);
                    %s.commit('setAlwaysShowScrollbars', window.mobileTabsSaved.scrollbars);
                    delete window.mobileTabsSaved;
                    delete window.mobileTabsSeeded;
                    delete window.mobileTabsOriginalIds;
                    delete window.mobileTabsReset;
                    """, STORE, STORE, STORE));
            }
        }
    }

    @Test
    public void disablingTabsKeepsOnePageAndRemovesMobileTabActions() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> reference.set(activity.getBridge().getWebView()));
            WebView view = reference.get();
            await(view, "!!document.querySelector('.app') && " + STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            TutorialTestHelper.dismissIfPending(view);
            String saved = evaluate(view, """
                JSON.stringify((() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    return { tabs: store.state.tabs, enabled: store.getters.getEnableMobileTabs,
                        layout: store.getters.getCapacitorLayoutMode, scale: store.getters.getUiScale };
                })())
                """);
            try {
                evaluate(view, STORE + ".dispatch('updateEnableMobileTabs', true);" +
                    STORE + ".commit('setCapacitorLayoutMode', 'phone');" + STORE + ".commit('setUiScale', 100)");
                await(view, "!!document.querySelector('.capacitorPhoneTabSwitcherButton')");
                // Exercise the actual long-press link menu and tab creation path.
                evaluate(view, """
                    (() => {
                        const link = document.createElement('a');
                        link.id = 'disable-tabs-link';
                        link.href = location.href.split('#')[0] + '#/history';
                        link.textContent = 'History';
                        document.querySelector('.app').append(link);
                        link.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
                    })()
                    """);
                await(view, "!!document.querySelector('.mobileLinkActions')");
                clickText(view, ".mobileLinkActions button", "Context Menu.Open in a New Tab");
                await(view, STORE + ".getters.getActiveTab?.route.path === '/history' && " +
                    STORE + ".getters.getActiveTab?.loadState === 'loaded' && " + STORE + ".getters.getTabs.length > 1");
                String currentId = evaluate(view, STORE + ".getters.getPresentedTabId");
                String openTabIds = "JSON.stringify(" + STORE + ".getters.getTabs.map(tab => tab.id))";
                String previousTabs = evaluate(view, openTabIds);
                evaluate(view, STORE + ".dispatch('showSettingsWindow')");
                await(view, "!!document.querySelector('.settingsMenu [data-section=general]')");
                evaluate(view, "document.querySelector('.settingsMenu [data-section=general]').click()");
                await(view, "!!document.querySelector('.settingsWindow [data-settings-tab=tabs]')");
                evaluate(view, "document.querySelector('.settingsWindow [data-settings-tab=tabs]').click()");
                await(view, "!!document.querySelector('[data-setting-key=enableMobileTabs] .switch-label')");
                evaluate(view, "document.querySelector('[data-setting-key=enableMobileTabs] .switch-label').click()");
                await(view, STORE + ".getters.getEnableMobileTabs === false && " + STORE + ".getters.getTabs.length === 1");
                assertEquals("The current page survives", currentId, evaluate(view, STORE + ".getters.getPresentedTabId"));
                assertEquals("No hidden background page or closed-tab history survives", "true", evaluate(view,
                    "document.querySelectorAll('.tabContent').length === 1 && " + STORE + ".getters.getClosedTabs.length === 0"));
                evaluate(view, STORE + ".dispatch('hideSettingsWindow')");
                await(view, "!document.querySelector('.settingsWindow')");
                for (String layout : new String[] {"phone", "tablet"}) {
                    for (int scale : new int[] {100, 125}) {
                        evaluate(view, STORE + ".commit('setCapacitorLayoutMode', '" + layout + "');" +
                            STORE + ".commit('setUiScale', " + scale + ")");
                        await(view, "!document.querySelector('.capacitorPhoneTabSwitcher, .capacitorTabletTabBar') && " +
                            "document.querySelector('.app').classList.contains('capacitor" +
                            (layout.equals("phone") ? "Phone" : "Tablet") + "Layout')");
                        assertEquals("No empty tab-strip space", "false", evaluate(view,
                            "document.querySelector('.app').classList.contains('topTabs')"));
                        assertEquals("Content clears the fixed header in " + layout + " layout at scale " + scale,
                            "true", evaluate(view, """
                                (() => {
                                    const header = document.querySelector('.topNav').getBoundingClientRect();
                                    const content = document.querySelector('.app > .routerView').getBoundingClientRect();
                                    return content.top >= header.bottom - 1 && content.top <= header.bottom + 19;
                                })()
                                """));
                    }
                }
                evaluate(view, "document.querySelector('#disable-tabs-link').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
                await(view, "!!document.querySelector('.mobileLinkActions')");
                assertEquals("Long press cannot open a new tab", "false", evaluate(view, """
                    [...document.querySelectorAll('.mobileLinkActions button')].some(button =>
                        button.textContent.trim() === document.querySelector('#app').__vue_app__.config.globalProperties.$t('Context Menu.Open in a New Tab'))
                    """));
                clickText(view, ".mobileLinkActions button", "Share.Open Link");
                await(view, "!document.querySelector('.mobileLinkActions')");
                evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/userplaylists')");
                await(view, STORE + ".getters.getPresentedTab.route.path === '/userplaylists'");
                assertEquals("Ordinary navigation stays in the current page", currentId, evaluate(view, STORE + ".getters.getPresentedTabId"));
                scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, STORE + ".getters.getPresentedTab.route.path === '/history'");
                // Mark the old page so the wait cannot pass before it unloads.
                evaluate(view, "window.disableTabsBeforeReload = true; location.reload()");
                await(view, "!window.disableTabsBeforeReload && !!document.querySelector('.app') && " +
                    STORE + ".getters.getActiveTab?.loadState === 'loaded'");
                assertEquals("The preference survives restarting the renderer", "true", evaluate(view,
                    STORE + ".getters.getEnableMobileTabs === false && " + STORE + ".getters.getTabs.length === 1 && " +
                    "!document.querySelector('.capacitorPhoneTabSwitcher, .capacitorTabletTabBar')"));
                recordTabSwitcherEvents(view);
                evaluate(view, STORE + ".dispatch('updateEnableMobileTabs', true);" + STORE + ".commit('setCapacitorLayoutMode', 'phone')");
                await(view, "!!document.querySelector('.capacitorPhoneTabSwitcherButton')");
                assertEquals("The hidden tabs come back after restarting the renderer", previousTabs, evaluate(view, openTabIds));
                evaluate(view, "tabSwitcherEvents.push(`${Math.round(performance.now())} tapping, button found: ${!!document.querySelector('.capacitorPhoneTabSwitcherButton')}`);" +
                    "document.querySelector('.capacitorPhoneTabSwitcherButton').click()");
                try {
                    await(view, "!!document.querySelector('.capacitorPhoneTabDialog')");
                } catch (AssertionError error) {
                    throw new AssertionError(error.getMessage() + " Tab switcher events: " + evaluate(view, "tabSwitcherEvents"), error);
                }
                evaluate(view, "[...document.querySelectorAll('.capacitorPhoneTabDialog button')].find(button => button.title === document.querySelector('#app').__vue_app__.config.globalProperties.$t('New Tab')).click()");
                await(view, STORE + ".getters.getTabs.length === JSON.parse(" + previousTabs + ").length + 1");
            } finally {
                evaluate(view, "document.querySelector('#disable-tabs-link')?.remove();" +
                    "(async () => { const saved = JSON.parse(" + saved + "); const store = " + STORE + ";" +
                    "await store.dispatch('updateEnableMobileTabs', true); store.commit('setTabsState', saved.tabs);" +
                    "store.commit('setPresentedTab', saved.tabs.presentedTabId);" +
                    "store.commit('setCapacitorLayoutMode', saved.layout); store.commit('setUiScale', saved.scale);" +
                    "await store.dispatch('updateEnableMobileTabs', saved.enabled); window.disableTabsRestored = true; })()");
                await(view, "window.disableTabsRestored === true");
            }
        }
    }

    /** Records what happens to the phone tab switcher, to explain a tap that doesn't open it. */
    private static void recordTabSwitcherEvents(WebView view) throws Exception {
        evaluate(view, """
            (() => {
                const events = window.tabSwitcherEvents = [];
                const note = text => events.push(`${Math.round(performance.now())} ${text}`);
                const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                note(`start, splash: ${!!document.querySelector('#startup-splash')}, prompt: ${store.getters.isAnyPromptOpen}, ` +
                    `active: ${store.getters.getActiveTabId}, presented: ${store.getters.getPresentedTabId}`);
                store.subscribe(({ type, payload }) => {
                    if (/Tab|Prompt|LayoutMode|TvLayout/.test(type)) note(`${type} ${JSON.stringify(payload)?.slice(0, 80)}`);
                });
                document.addEventListener('startup-splash-hidden', () => note('splash hidden'));
                document.addEventListener('visibilitychange', () => note(document.visibilityState));
                document.addEventListener('click', event => note(`click on ${event.target.className}`), true);
                window.addEventListener('resize', () => note(`resize ${innerWidth}x${innerHeight}`));
                window.addEventListener('error', event => note(`error ${event.message}`));
                window.addEventListener('unhandledrejection', event => note(`rejection ${event.reason?.stack ?? event.reason}`));
                const watched = '.capacitorPhoneTabSwitcher, .capacitorPhoneTabOverlay, .topNav, .routerView';
                new MutationObserver(records => {
                    for (const { type, target, addedNodes, removedNodes } of records) {
                        if (type === 'attributes') {
                            if (target.matches('.capacitorPhoneTabSwitcherButton')) note(`expanded ${target.ariaExpanded}`);
                            continue;
                        }
                        for (const [change, nodes] of [['added', addedNodes], ['removed', removedNodes]]) {
                            for (const node of nodes) {
                                if (node.matches?.(watched) || node.querySelector?.(watched)) note(`${change} ${node.className}`);
                            }
                        }
                    }
                }).observe(document.body, { childList: true, subtree: true, attributeFilter: ['aria-expanded'] });
            })()
            """);
    }

    private static void openPhoneTabHistory(WebView view) throws Exception {
        evaluate(view, "document.querySelector('.capacitorPhoneTabSwitcherButton').click()");
        await(view, "!!document.querySelector('.capacitorPhoneTabTarget[aria-selected=\"true\"]')");
        evaluate(view, "document.querySelector('.capacitorPhoneTabTarget[aria-selected=\"true\"]')" +
            ".dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
        await(view, "!!document.querySelector('.capacitorTabActions')");
        clickText(view, ".capacitorTabActions button", "Tab Organizer.Tab History");
        await(view, "!!document.querySelector('.capacitorPhoneTabHistoryEntry') && " +
            "!document.querySelector('.capacitorTabActionsBackdrop')");
    }

    private static void clickText(WebView view, String selector, String text) throws Exception {
        evaluate(view, "[...document.querySelectorAll('" + selector + "')].find(button => button.textContent.trim() === document.querySelector('#app').__vue_app__.config.globalProperties.$t('" + text + "')).click()");
    }

    private static String evaluate(WebView view, String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch latch = new CountDownLatch(1);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> view.evaluateJavascript(script, value -> {
            result.set(value);
            latch.countDown();
        }));
        assertTrue("JavaScript responds", latch.await(15, TimeUnit.SECONDS));
        return result.get();
    }

    private static void await(WebView view, String script) throws Exception {
        long deadline = android.os.SystemClock.uptimeMillis() + 15000;
        while (android.os.SystemClock.uptimeMillis() < deadline) {
            if ("true".equals(evaluate(view, script))) return;
            Thread.sleep(100);
        }
        assertEquals(script + " DOM: " + evaluate(view, "document.body.innerText") +
            " tabs: " + evaluate(view, STORE + ".getters.getTabs.length"), "true", evaluate(view, script));
    }
}

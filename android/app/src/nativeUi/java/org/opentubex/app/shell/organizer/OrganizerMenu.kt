package org.opentubex.app.shell.organizer

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellRow

@Composable
private fun organizerMenu(session: TabSession): List<MenuEntry> = buildList {
    val hasClosed = session.closedTabs.isNotEmpty()
    add(MenuEntry(t("New Incognito Tab"), "user-secret") {
        TabStore.create(incognito = true)
        Organizer.close()
    })
    add(MenuEntry(t("Context Menu.Reopen Closed Tab"), "arrow-rotate-left", enabled = hasClosed) {
        TabStore.reopenClosed()
        Organizer.close()
    })
    add(MenuEntry(t("Tab Organizer.Recently Closed"), "clock-rotate-left", enabled = hasClosed) { Organizer.view = OrganizerView.Closed })
    if (Organizer.view == OrganizerView.Open) {
        val unpinned = session.tabs.filterNot(Tab::isPinned)
        add(MenuEntry(t("Context Menu.Select Tabs"), "check-double", onSelect = Organizer::startSelection))
        add(MenuEntry(t("Tab Organizer.Close All"), "rectangle-xmark", enabled = unpinned.isNotEmpty(), destructive = true) { closeTabs(unpinned) })
    }
}

/** What the organizer offers beyond its cards. It covers its button in the corner, like the menus of mobile browsers. */
@Composable
internal fun OrganizerMenu(session: TabSession, isOpen: Boolean, onClose: () -> Unit) {
    BackHandler(isOpen, onClose)
    val shape = Otx.shapes.extraLarge
    val title = t("More")
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    if (isOpen) Box(Modifier.fillMaxSize().pointerInput(Unit) {
        awaitEachGesture {
            awaitFirstDown()
            onClose()
        }
    })
    Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).padding(8.dp), Alignment.TopEnd) {
        AnimatedVisibility(
            isOpen,
            enter = fadeIn(ShellMotion.defaultEffects()) + scaleIn(ShellMotion.defaultSpatial(), 0.92f, TransformOrigin(if (isRtl) 0f else 1f, 0f)),
            exit = fadeOut(ShellMotion.fastEffects()),
        ) {
            Column(
                Modifier
                    .elevation(Elevation.Menu, shape)
                    .background(lerp(Otx.colors.card, Otx.colors.background, 0.04f), shape)
                    .border(lineWidth(1.dp), Otx.colors.border.copy(alpha = Otx.colors.border.alpha * 0.55f), shape)
                    .clip(shape)
                    .keyFocusArea(Unit, traps = true)
                    .semantics { paneTitle = title }
                    .scrollsWithBar()
                    .padding(8.dp)
                    .width(IntrinsicSize.Max)
                    .widthIn(min = 224.dp),
            ) {
                for (entry in organizerMenu(session)) ShellRow(
                    entry.label,
                    onClick = {
                        onClose()
                        entry.onSelect()
                    },
                    icon = entry.icon,
                    enabled = entry.enabled,
                    tint = if (entry.destructive) Otx.colors.errorText else Color.Unspecified,
                    padding = 12.dp,
                )
            }
        }
    }
}

package org.opentubex.app.player.menu

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.formatTimeAgo
import org.opentubex.app.design.Grayscale
import org.opentubex.app.design.Otx
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.controls.Storyboard
import org.opentubex.app.player.controls.StoryboardSheets
import org.opentubex.app.player.controls.drawFrame
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.controls.rememberStoryboardSheets
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.control.SeekHistory
import org.opentubex.app.player.model.PlayerModel

/** The places the viewer left. A list in the grid menu too, as tiles have no clear order and no room for a frame and a chapter. */
@Composable
internal fun SeekHistoryMenu(model: PlayerModel, state: PlayerState, storyboard: Storyboard?) {
    val history = state.seekHistory
    val listed = history.listed
    // Every row is drawn, also those out of sight, so each one keeps its sheet.
    val sheets = rememberStoryboardSheets(storyboard, SeekHistory.MAX_ENTRIES)
    for (entry in listed) {
        val time = formatTime(entry.position)
        val chapter = model.chapters.lastOrNull { it.startSeconds <= entry.position }?.title?.takeIf(String::isNotEmpty)
        val ago = formatTimeAgo(entry.leftAt)
        val isCurrent = entry === history.revisited
        PlayerSurface(
            listOfNotNull(time, chapter, ago).joinToString(" · "), { model.seeking.jumpTo(entry.position); model.controls.closeSubmenu() },
            Modifier.fillMaxWidth().heightIn(min = 44.dp), corner = 10.dp, fill = if (isCurrent) Otx.colors.primary.copy(alpha = 0.32f) else Color.Transparent, isOn = isCurrent.takeIf { it },
        ) {
            Row(Modifier.fillMaxWidth().padding(start = 8.dp, top = 5.dp, end = 14.dp, bottom = 5.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                if (storyboard != null) Frame(storyboard, sheets, entry.position, state.durationSeconds, isDownloaded = model.page.downloaded)
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                    Text(time, color = OnVideo, style = Otx.type.label.copy(lineHeight = 17.5.sp, fontWeight = FontWeight.SemiBold).tabular(), maxLines = 1)
                    if (chapter != null) Text(chapter, color = OnVideo.copy(alpha = 0.75f), style = Otx.type.caption.copy(lineHeight = 15.sp).userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Text(ago, color = OnVideo.copy(alpha = 0.75f), style = Otx.type.caption, maxLines = 1)
            }
        }
    }
}

/** The picture of a moment, with how far into the video that is. */
@Composable
private fun Frame(storyboard: Storyboard, sheets: StoryboardSheets, position: Double, duration: Double?, isDownloaded: Boolean) {
    val frame = storyboard.nearest(position)
    val filter = Grayscale.contentFilter(isDownloaded)
    val played = Otx.colors.primary
    Canvas(Modifier.size(76.dp, 43.dp).clip(Otx.shapes.corner(6.dp))) {
        drawRect(Color.White.copy(alpha = 0.08f))
        // Pictures of another shape cover the whole space, too.
        if (frame != null) {
            val width = maxOf(size.width, size.height * frame.aspectRatio)
            val shown = Size(width, width / frame.aspectRatio)
            drawFrame(frame, sheets, Offset((size.width - shown.width) / 2, (size.height - shown.height) / 2), shown, filter)
        }
        val bar = 3.dp.toPx()
        val top = size.height - bar
        drawRect(Color.White.copy(alpha = 0.35f), Offset(0f, top), Size(size.width, bar))
        if (duration != null && duration > 0) drawRect(played, Offset(0f, top), Size(size.width * (position / duration).toFloat().coerceIn(0f, 1f), bar))
    }
}

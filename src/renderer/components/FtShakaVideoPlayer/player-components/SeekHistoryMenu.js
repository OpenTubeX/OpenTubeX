import shaka from 'shaka-player'
import { watch } from 'vue'

import i18n from '../../../i18n/index'
import { getListedSeekHistoryEntries } from '../../../helpers/player/seekHistory'
import { findNearestFrame, getStoryboardFrame, setFrameImage } from '../../../helpers/player/storyboardFrame'
import { formatDurationAsTimestamp, getRelativeTimeFromDate } from '../../../helpers/utils'
import { drawMappedIcon } from './mappedIcon'
import { scheduleOverflowMenuScrollClamp } from './overflowMenu'

// Keep in sync with `.seek-history-frame` in `playerMenu.css`.
const FRAME_WIDTH = 76
const FRAME_HEIGHT = 43

export class SeekHistoryMenu extends shaka.ui.SettingsMenu {
  /**
   * @param {import('vue').Ref<import('../../../helpers/player/seekHistory').SeekHistory>} history
   * @param {import('vue').Ref<{ title: string, startSeconds: number }[]>} chapters
   * @param {(position: number) => void} selectPosition
   * @param {() => void} forget
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(history, chapters, selectPosition, forget, parent, controls) {
    super(parent, controls)

    /** @private Follows the selected icon pack */
    this.stopIconWatch_ = drawMappedIcon(this.icon.getSvgElement(), () => 'clock-rotate-left')

    this.button.classList.add('seek-history-button', 'shaka-tooltip-status')
    this.menu.classList.add('seek-history-menu')

    /** @private */
    this.history_ = history
    /** @private */
    this.chapters_ = chapters

    /** @private */
    this.forgetButton_ = document.createElement('button')
    // The phone layout moves it into its header while it fits (`setupPhoneOptionsMenu`)
    this.forgetButton_.classList.add('seek-history-forget', 'ft-submenu-header-action')
    this.forgetButton_.role = 'menuitem'
    const forgetIcon = new shaka.ui.Icon(this.forgetButton_)
    /** @private */
    this.stopForgetIconWatch_ = drawMappedIcon(forgetIcon.getSvgElement(), () => 'trash')
    /** @private */
    this.forgetLabel_ = document.createElement('span')
    this.forgetButton_.append(this.forgetLabel_)

    /** @private One element, so that the phone layout zooms the list as a whole */
    this.entries_ = document.createElement('div')
    this.entries_.classList.add('seek-history-entries')
    this.entries_.role = 'group'
    this.menu.append(this.forgetButton_, this.entries_)

    // Runs after Shaka's listener, which closes the submenu and returns the focus to its button.
    this.eventManager.listen(this.menu, 'click', (/** @type {MouseEvent} */ event) => {
      const target = /** @type {HTMLElement} */ (event.target)
      const entry = target.closest('.seek-history-entry')
      if (entry) selectPosition(Number(entry.dataset.position))
      else if (this.forgetButton_.contains(target)) forget()
    })

    // Shaka opens the menu first, so only the text and frames change under the focus it moves.
    this.eventManager.listen(this.button, 'click', () => {
      this.updateLeftAtLabels_()
      this.updateFrames_()
    })

    /** @private */
    this.stopHistoryWatch_ = watch([history, chapters], () => this.updateEntries_())

    this.updateLocalizedStrings()
  }

  release() {
    this.stopHistoryWatch_()
    this.stopIconWatch_()
    this.stopForgetIconWatch_()
    super.release()
  }

  /** @override */
  updateLocalizedStrings() {
    const label = i18n.global.t('Video.Player.Seek History.Seek History')
    this.button.ariaLabel = label
    this.nameSpan.textContent = label
    this.backSpan.textContent = label
    this.backButton.ariaLabel = this.localization.resolve('BACK')
    this.forgetLabel_.textContent = i18n.global.t('Video.Player.Seek History.Forget')

    this.updateEntries_()
  }

  /** @private */
  updateEntries_() {
    const { entries, index } = this.history_.value
    const listedEntries = getListedSeekHistoryEntries(this.history_.value)
    const previousCount = this.entries_.childElementCount

    this.entries_.replaceChildren(...listedEntries.map(entry => this.createEntry_(entry, entry === entries[index])))
    // Removing the video from the watch history can empty the open list.
    this.forgetButton_.classList.toggle('shaka-hidden', listedEntries.length === 0)

    this.updateLeftAtLabels_()
    // Frames download storyboard sheets, so they wait until the menu opens.
    if (this.isSubMenuOpened) this.updateFrames_()

    const status = i18n.global.t('Video.Player.Seek History.Positions', { count: listedEntries.length }, listedEntries.length)
    this.currentSelection.textContent = status
    this.button.setAttribute('shaka-status', status)

    if (this.isSubMenuOpened && listedEntries.length < previousCount) {
      scheduleOverflowMenuScrollClamp(this.parent, this.entries_)
    }

    this.checkAvailability()
  }

  /**
   * @param {import('../../../helpers/player/seekHistory').SeekHistoryEntry} entry
   * @param {boolean} current
   * @private
   */
  createEntry_({ position, leftAt }, current) {
    const button = document.createElement('button')
    button.classList.add('seek-history-entry')
    button.role = 'menuitemradio'
    button.ariaChecked = String(current)
    button.dataset.position = String(position)

    const frame = document.createElement('span')
    frame.classList.add('seek-history-frame')
    frame.ariaHidden = 'true'
    const image = document.createElement('span')
    image.classList.add('seek-history-frame-image')
    const progress = document.createElement('span')
    progress.classList.add('seek-history-progress')
    frame.append(image, progress)

    const place = document.createElement('span')
    place.classList.add('seek-history-place')
    const timestamp = document.createElement('span')
    timestamp.classList.add('seek-history-timestamp')
    timestamp.classList.toggle('shaka-chosen-item', current)
    timestamp.textContent = formatDurationAsTimestamp(position)
    place.append(timestamp)

    const chapterTitle = this.chapters_.value.findLast(({ startSeconds }) => startSeconds <= position)?.title
    if (chapterTitle) {
      const chapter = document.createElement('span')
      chapter.classList.add('seek-history-chapter')
      chapter.dir = 'auto'
      chapter.textContent = chapterTitle
      place.append(chapter)
    }

    const leftAtLabel = document.createElement('span')
    leftAtLabel.classList.add('seek-history-left-at')
    leftAtLabel.dataset.leftAt = String(leftAt)

    button.append(frame, place, leftAtLabel)
    return button
  }

  /** @private */
  updateLeftAtLabels_() {
    const now = Date.now()
    for (const label of this.menu.querySelectorAll('.seek-history-left-at')) {
      label.textContent = getRelativeTimeFromDate(Number(label.dataset.leftAt), true, true, now)
    }
  }

  /** @private */
  async updateFrames_() {
    const hasStoryboard = this.player.getImageTracks().length > 0
    this.menu.classList.toggle('seek-history-with-frames', hasStoryboard)
    if (!hasStoryboard) return

    const duration = this.video.duration
    const entries = [...this.menu.querySelectorAll('.seek-history-entry')]
    const thumbnails = await Promise.all(entries.map(async (entry) => {
      const position = Number(entry.dataset.position)
      entry.querySelector('.seek-history-progress').style.inlineSize = `${position / duration * 100}%`

      const thumbnail = await findNearestFrame(time => getStoryboardFrame(this.player, time), position)
      if (thumbnail) drawFrame(entry.querySelector('.seek-history-frame-image'), thumbnail)
      return thumbnail
    }))

    // The history can have changed in the meantime, which looks up the new entries' frames.
    if (entries[0]?.isConnected && thumbnails.every(thumbnail => !thumbnail)) {
      this.menu.classList.remove('seek-history-with-frames')
    }
  }

  /** @override */
  checkAvailability() {
    const wasHidden = this.button.classList.contains('shaka-hidden')
    const hidden = this.history_.value.entries.length === 0 || this.isSubMenuOpened
    const hadFocus = this.button.ownerDocument.activeElement === this.button
    this.button.classList.toggle('shaka-hidden', hidden)

    // Only an empty history hides the entry while the menu shows it.
    if (hidden && !wasHidden && !this.isSubMenuOpened) {
      if (hadFocus) this.parent.querySelector(':scope > button:not(.shaka-hidden)')?.focus()
      scheduleOverflowMenuScrollClamp(this.parent)
    }
  }
}

/**
 * Covers the frame's box, so that portrait videos fill it too.
 * @param {HTMLElement} image
 * @param {import('shaka-player').default.extern.Thumbnail} thumbnail
 */
function drawFrame(image, thumbnail) {
  const aspectRatio = thumbnail.width && thumbnail.height ? thumbnail.width / thumbnail.height : FRAME_WIDTH / FRAME_HEIGHT
  const width = Math.max(FRAME_WIDTH, FRAME_HEIGHT * aspectRatio)
  const height = width / aspectRatio
  setFrameImage(image, thumbnail, width, height)
  image.style.translate = `${(FRAME_WIDTH - width) / 2}px ${(FRAME_HEIGHT - height) / 2}px`
}

export const DEVICE_LOCAL_SETTING_KEYS = new Set([
  'autoPictureInPictureTriggers',
  'autoUnloadTabs',
  'autoUnloadMemoryThreshold',
  'autoUnloadTabPercentage',
  'autoUpdateChannelVolumes',
  'channelVolumes',
  'continuePlaybackWhenScreenIsLocked',
  'controlBarButtons',
  'customTitleBar',
  'defaultVolume',
  'displayVideoPlayButton',
  'enableClosedAppSubscriptionRefresh',
  'enableMobileChapterTaps',
  'enableMobileFullscreenSeek',
  'enableMobileFullscreenSwipe',
  'enableMobileTabs',
  'enablePullToRefresh',
  'enableUploadNotifications',
  'notificationMode',
  'fullscreenRotationIgnoresSystemLock',
  'hiddenPlayerMenuControls',
  'hideToTrayOnClose',
  'hideToTrayOnMinimize',
  'inactiveChannelNotificationDays',
  'indexSubscribedChannels',
  'keepStatusBarHiddenInFullscreen',
  'useTrayIcon',
  // TVs start without it, since it slows down their graphics.
  'useFrostedGlassPlayerUi',
  'keepPlayingOnNavigation',
  'mobileFullscreenBrightness',
  'mobileLeftSwipeAction',
  'mobileRightSwipeAction',
  'modalBackdrop',
  'onlyShowImportantToasts',
  'playerMenuControls',
  'rememberTabNavigationHistory',
  'rememberVolume',
  'rotateFullscreenToLandscape',
  'saveChannelData',
  'showMobileSeekPreview',
  'showProgressBarToast',
  'showTabPreviews',
  'showTaskbarMediaButtons',
  'switchToAudioInBackground',
  'tabBarPosition',
  'tabLoadingIndicator',
  'twitchLiveNotifications',
  'verticalTabHeight',
  'thumbnailLeftSwipeAction',
  'thumbnailRightSwipeAction',
  'ytDlpDownloadFolderPath',
  'ytDlpPlaybackCookiesPath',
  'videoVolumeMouseScroll',
])

/**
 * Settings with platform-specific behavior must stay local to each device
 * instead of overwriting preferences on other devices during settings sync.
 *
 * @param {string} settingKey
 * @returns {boolean}
 */
export function isSettingSyncableOnPlatform(settingKey) {
  return !DEVICE_LOCAL_SETTING_KEYS.has(settingKey)
}

/**
 * Settings that belong to one topic but live in different categories, so
 * each place links to the others. Each link names the locale key of the
 * setting's label as settings search lists it; `settingKey` picks its
 * control when it shares the label with another one.
 * @type {Record<string, { key: string, settingKey?: string }[]>}
 */
export const RELATED_SETTINGS = {
  history: [
    { key: 'Settings.Privacy Settings.Cache Video Metadata', settingKey: 'enableVideoMetadataCache' },
    { key: 'Settings.Privacy Settings.Remove Watch History' },
    { key: 'Settings.YouTube Account Settings.YouTube Watch History' },
    { key: 'Settings.Theme Settings.Visible Search Suggestions' }
  ],
  notifications: [
    { key: 'Settings.Theme Settings.Only Show Important Notifications' },
    { key: 'Settings.Subscription Settings.Notify About New Uploads' },
    { key: 'Settings.Distraction Free Settings.Digital Wellbeing.Silence Upload Notifications at Bedtime' }
  ],
  appNotifications: [
    { key: 'Settings.General Settings.Notifications.Notifications', settingKey: 'notificationMode' }
  ],
  subscriptionFeed: [
    { key: 'Settings.General Settings.Notifications.Notifications', settingKey: 'notificationMode' },
    { key: 'Settings.Privacy Settings.Cache Video Metadata', settingKey: 'enableVideoMetadataCache' },
    { key: 'Settings.Channel Settings.Enable Channel Playback Settings' },
    { key: 'Settings.Download Settings.Automatic Downloads' }
  ],
  channelPlayback: [
    { key: 'Channel.Subscription settings' },
    { key: 'Settings.Download Settings.Automatic Downloads' }
  ],
  translation: [
    { key: 'Settings.Player Settings.Auto Select Dubs' },
    { key: 'Settings.Player Settings.Caption Appearance.Auto-select Translated Captions' },
    { key: 'Settings.Player Settings.Voice-over Translation.Enable' }
  ],
  playerAppearance: [
    { key: 'Settings.Player Settings.Sections.Player Controls' },
    { key: 'Settings.Control Bar.Title' }
  ],
  playerControls: [
    { key: 'Settings.Control Bar.Title' },
    { key: 'Settings.Theme Settings.Use Grid Player Menu' }
  ],
  tabBehavior: [
    { key: 'Settings.Theme Settings.Tab Layout.Tab Layout' },
    { key: 'Settings.Tab Unloading.Automatically unload tabs' }
  ],
  tabAppearance: [
    { key: 'Settings.General Settings.Startup Behavior.Startup Behavior' },
    { key: 'Settings.General Settings.New Tab Position.New Tab Position' },
    { key: 'Settings.Tab Unloading.Automatically unload tabs' }
  ],
  videoListDisplay: [
    { key: 'Settings.Distraction Free Settings.Display Titles Without Excessive Capitalisation' },
    { key: 'Settings.Distraction Free Settings.Shorten View Counts' },
    { key: 'Settings.Distraction Free Settings.Show Watch Dates' }
  ]
}

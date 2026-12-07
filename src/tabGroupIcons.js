export const TAB_GROUP_ICONS = [
  'layer-group', 'folder-open', 'bookmark', 'heart', 'film', 'gamepad',
  'flask', 'palette', 'globe', 'podcast', 'clock', 'puzzle-piece',
  'users', 'chart-line', 'calendar-days', 'images', 'headphones',
  'newspaper', 'graduation-cap', 'book-open', 'lightbulb', 'code', 'smartphone',
  'rocket', 'landmark', 'language', 'futbol', 'person-running', 'heart-pulse',
  'utensils', 'leaf', 'car', 'house', 'wrench', 'camera',
  'tv', 'face-smile', 'skull', 'fire', 'shirt', 'cart-shopping',
  'money-check-dollar'
]

export function normalizeTabGroupIcon(value) {
  return TAB_GROUP_ICONS.includes(value) ? value : 'layer-group'
}

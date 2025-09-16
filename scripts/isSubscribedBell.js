function isSubscribedBell() {
  let el = document.querySelector("#notification-preference-button > ytd-subscription-notification-toggle-button-renderer-next > yt-button-shape > button")
  if (el) {
    return el.getAttribute('aria-label').includes('Current setting is all notifications')
  }
  return false
}
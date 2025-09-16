liked_now = false;
function likeVideo(likeButton) {
  if (!isSubscribedBell()) {
    return;
  }
  if (!liked_now && likeButton.getAttribute('aria-pressed') === 'true') {
    changeLikeColor('#aaf4f4')
  } else {
    changeLikeColor()
    likeButton.click()
    liked_now = true;
  }
}
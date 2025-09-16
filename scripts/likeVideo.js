function likeVideo(likeButton) {
  if (!isSubscribedBell()) {
    return;
  }
  if (likeButton.getAttribute('aria-pressed') === 'true') {
    changeLikeColor('#aaf4f4')
  } else {
    changeLikeColor()
    likeButton.click()
  }
}
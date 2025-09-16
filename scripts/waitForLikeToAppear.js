function waitForLikeToAppear() {
  let likeButton = document.querySelector("#menu.ytd-watch-metadata .ytLikeButtonViewModelHost button");
  if (likeButton) {
    return likeButton
  }
}
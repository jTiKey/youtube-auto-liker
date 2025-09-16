function initializeObserver() {
  let observer = new MutationObserver(() => {
    const likeButton = waitForLikeToAppear()
    if (likeButton && !initialLoad) {
      initialLoad = true
      likeVideo(likeButton)
      observer.disconnect()
    }
  })
  let node = findObserverNode()
  observer.observe(node, { childList: true, subtree: true })
}

initializeObserver()
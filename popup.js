(() => {
  'use strict';

  const list = document.getElementById('list');
  const empty = document.getElementById('empty');
  const count = document.getElementById('count');

  function channelUrl(id) {
    return `https://www.youtube.com${id}/videos`;
  }

  function renderItem(channel) {
    const li = document.createElement('li');

    const link = document.createElement('a');
    link.href = channelUrl(channel.id);
    link.target = '_blank';
    link.rel = 'noopener';
    link.title = channel.id;
    link.textContent = channel.name || channel.id;
    if (channel.id.startsWith('/@') && channel.name !== channel.id.slice(1)) {
      const handle = document.createElement('span');
      handle.className = 'handle';
      handle.textContent = channel.id.slice(1);
      link.append(handle);
    }

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = `Stop auto-liking ${channel.name || channel.id}`;
    remove.setAttribute('aria-label', remove.title);
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      await ytAutoLikeStorage.disableChannel(channel.id);
      render();
    });

    li.append(link, remove);
    return li;
  }

  async function render() {
    const channels = await ytAutoLikeStorage.listChannels();
    list.replaceChildren(...channels.map(renderItem));
    list.hidden = channels.length === 0;
    empty.hidden = channels.length !== 0;
    count.textContent = channels.length ? String(channels.length) : '';
  }

  ytAutoLikeStorage.onChannelsChanged(render);
  render();
})();

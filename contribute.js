// The window that "Contribute" opens, in both pages: how to send a disk.
function openContribute() {
  document.getElementById('contribute')?.remove();
  // Not written whole anywhere: this file is public, and spam robots read it
  const address = ['ataristfloppydb', 'gooddatalabs.com'].join('@');
  const lines = [
    'File:',
    'Name:',
    'Author:',
    'Category: (HOMEBREW_GAMES, AI_GAMES, GAMES, DEMOS, INTROS, MUSIC or GRAPHICS)',
    'Computer: (ST and STE, ST only, STE only, TT or Falcon)',
    'Description: (one or two sentences, in one line)',
    'Notes: (how to start it, memory, disk 1 of 2, optional)',
    '',
    'I made these disks, or I have the author\'s permission to publish them in the public database and in SidecarTridge apps.',
  ];
  const mail = `mailto:${address}?subject=${encodeURIComponent('Disk for the Atari ST Public Floppy Database')}` +
    `&body=${encodeURIComponent(lines.join('\r\n'))}`;

  const dialog = document.createElement('dialog');
  dialog.id = 'contribute';
  dialog.setAttribute('aria-labelledby', 'contributeTitle');
  // The padding is this div's: a click on the dialog itself is one outside it
  dialog.innerHTML = `<div>
    <h3 id="contributeTitle">Send us your disk</h3>
    <div data-step="choose">
      <p>Did you make a game, a demo or a music disk for the Atari ST? Send it to us. We test every disk and review it by hand before we publish it.</p>
      <a class="pure-button pure-button-primary" target="_blank" data-form
        href="https://github.com/sidecartridge/atarist-public-floppy-db/issues/new?template=submit-a-disk.yml">I have a GitHub account</a>
      <p>Fill in a short form on GitHub. The form is public: everyone can see what you write and the files you attach.</p>
      <button type="button" class="pure-button pure-button-primary" data-email>I don’t have a GitHub account</button>
      <p>Send it by email.</p>
    </div>
    <div data-step="email" hidden>
      <ol>
        <li>Write to:
          <input type="text" readonly aria-label="Email address" value="${address}">
          <a class="pure-button pure-button-primary" href="${mail}">Open my mail program</a>
          <button type="button" class="pure-button" data-copy="input">Copy address</button></li>
        <li>Attach your disk as an .ST image or in a .zip, or send a link to the page where you publish it. You can send several disks in one email.</li>
        <li>Fill in these lines, once for each disk:
          <textarea readonly rows="12" aria-label="Lines for the email">${lines.join('\n')}</textarea>
          <button type="button" class="pure-button" data-copy="textarea">Copy</button></li>
        <li>We reply by email when your disks are published, or if we have a question.</li>
      </ol>
      <p>Send only disks that you made, or that you have the author’s permission to publish.</p>
      <p><a target="_blank" href="https://docs.sidecartridge.com/sidecartridge-multidevice/publicfloppydb/#how-to-contribute">More about sending disks</a></p>
    </div>
    <div class="modal-buttons"><button type="button" class="pure-button" data-close>Close</button></div></div>`;

  const find = selector => dialog.querySelector(selector);
  dialog.addEventListener('click', event => {
    const at = event.target, field = at.dataset.copy;
    if (at === dialog || 'close' in at.dataset || 'form' in at.dataset) {
      dialog.close();
    } else if ('email' in at.dataset) {
      find('[data-step=choose]').hidden = true;
      find('[data-step=email]').hidden = false;
      find('[href^=mailto]').focus();
    } else if (field) {
      // navigator.clipboard needs HTTPS. If this fails, the text stays selected
      find(field).select();
      if (document.execCommand('copy')) at.textContent = 'Copied';
    }
  });
  document.body.append(dialog);
  dialog.showModal();
}

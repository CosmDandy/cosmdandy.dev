# cosmdandy.dev

Personal landing page. Static HTML + CSS, deployed via GitHub Pages.

## Deploy

1. Go to repo **Settings → Pages**
2. Source: **Deploy from a branch**
3. Branch: `master`, folder: `/ (root)`
4. Save

## DNS

Point the apex domain to GitHub Pages. Option A — CNAME flattening (Cloudflare, etc.):

```
CNAME   @   cosmdandy.github.io
```

Option B — A records (if provider doesn't support CNAME flattening):

```
A     @   185.199.108.153
A     @   185.199.109.153
A     @   185.199.110.153
A     @   185.199.111.153
```

After DNS propagates, enable **Enforce HTTPS** in Settings → Pages.

## Local dev

```bash
python3 -m http.server 8080
```

## Copyright

© 2026 Timofey Kondrashin. All rights reserved.

This repository is published so the site can be built in the open and its
history inspected, not as a template. Nothing here is licensed for reuse:
the page design, texts, images, the server schematic and the code that
generates it (`tools/`) may not be copied, modified or redistributed without
written permission.

Third-party assets keep their own licences: the Inter font under the
[SIL Open Font License 1.1](https://openfontlicense.org) and the recordings
edited into [mechanics.mp3](assets/mechanics.mp3) under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

Freesound recordings: [1U server fan](https://freesound.org/people/tt_runscript/sounds/732705/),
[computer case](https://freesound.org/people/Runey/sounds/59810/),
[metal drawer](https://freesound.org/people/AudioPapkin/sounds/816648/),
[drawer travel](https://freesound.org/people/AudioPapkin/sounds/816652/),
[metal slides](https://freesound.org/people/j1987/sounds/94986/),
[plastic catch](https://freesound.org/people/florian_reinke/sounds/63532/),
[5.25-inch floppy drive](https://freesound.org/people/micropolis/sounds/636260/),
[8-inch floppy drive](https://freesound.org/people/micropolis/sounds/637059/),
[USB connectors](https://freesound.org/people/mm.802/sounds/737898/) and
[power switch](https://freesound.org/people/cookies%2Bpolicy/sounds/556627/).

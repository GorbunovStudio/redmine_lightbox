Redmine Lightbox
================

[![Run Linters](https://github.com/alphanodes/redmine_lightbox/workflows/Run%20Linters/badge.svg)](https://github.com/alphanodes/redmine_lightbox/actions/workflows/linters.yml) [![Run Tests](https://github.com/alphanodes/redmine_lightbox/workflows/Tests/badge.svg)](https://github.com/alphanodes/redmine_lightbox/actions/workflows/tests.yml) [![Vitest](https://github.com/alphanodes/redmine_lightbox/workflows/Vitest/badge.svg)](https://github.com/alphanodes/redmine_lightbox/actions/workflows/vitest.yml)

This plugin lets you preview image (JPG, GIF, PNG, BMP, TIFF, WebP, AVIF, SVG) and PDF attachments in a lightbox based on [GLightbox](https://github.com/biati-digital/glightbox).

Requirements
------------

- Redmine 7.0 or higher
- Ruby 3.3 or higher

Installation and Setup
----------------------

For Redmine 7.0 or higher
-------------------------

- Clone this repo into your **redmine_root/plugins/** folder

  ```shell
  cd redmine
  git clone https://github.com/alphanodes/redmine_lightbox.git plugins/redmine_lightbox
  bundle config set --local without 'development test'
  bundle install
  ```

- Restart Redmine

For Redmine 6.1
---------------

If you are using Redmine 6.1, install the stable branch (v2.0.1):

```shell
cd redmine
git clone -b stable https://github.com/alphanodes/redmine_lightbox.git plugins/redmine_lightbox
bundle config set --local without 'development test'
bundle install
```

- Restart Redmine

Iframe slides for integrations
------------------------------

On pages where Lightbox is active, trusted integrations can mark a link with `data-lightbox-iframe` to add a same-origin HTTP(S) URL to the gallery at the same size as a PDF slide. Leave `href` pointing to the regular page for browsers without Lightbox. The optional `data-caption` sets the caption and `data-lightbox-thumbnail-label` sets the thumbnail text (defaults to “Preview”).

```html
<a href="/reports/42" data-lightbox-iframe="/reports/42/embed"
   data-caption="Monthly report" data-lightbox-thumbnail-label="Report">Monthly report</a>
```

Lightbox checks the initial URL's origin; it does not prevent redirects or navigation within the frame. The embedded endpoint must authorize access, allow same-origin framing, and isolate any untrusted content. Opening a nearby slide may preload the iframe, so the endpoint should be read-only and should not treat a request as a selection.

To close the active slide from inside that frame, dispatch this event on its iframe element:

```js
window.frameElement?.dispatchEvent(new Event('redmine-lightbox:close', { bubbles: true }));
```

Contribution and usage
----------------------

If you use our fork and have some improvements for it, please create a PR (we can discuss your changes in it).

Credits
-------

This is a fork of [redmine_lightbox2](https://github.com/paginagmbh/redmine_lightbox2), which was a fork of [redmine_lightbox](https://github.com/zipme/redmine_lightbox) plugin. Credits goes to @tofi86 and @zipme and all other distributors to these forks!

License
-------

*redmine_lightbox* plugin is developed under the [MIT License](LICENSE).

# Gallery Glow — build 1.1 (9)

Release package updated December 26, 2026. This document is the source for the
updated listing; publishing the website or uploading a TestFlight build does not
submit the app for App Review.

Gallery Glow 1.0 is now available on the
[App Store](https://apps.apple.com/app/id6779811163). The public listing was
verified October 28, 2026. Version 1.1 is the first update: it adds 12 works,
Live paintings, and faster artwork loading. The In-App Purchase is unchanged.

## URLs and contact

| App Store Connect field | Value |
|---|---|
| Marketing URL | `https://yssf-c.github.io/Gallery-Glow/` |
| Support URL | `https://yssf-c.github.io/Gallery-Glow/support.html` |
| Privacy Policy URL | `https://yssf-c.github.io/Gallery-Glow/privacy.html` |
| Public contact page | `https://yssf-c.github.io/Gallery-Glow/support.html#contact` |
| Public support email | `youssefcurry3@gmail.com` |

Keep the App Review contact's actual name, phone, and email in their dedicated
fields; a website is not a replacement for those private review-contact fields.
GitHub Pages publishes `main`, folder `/docs`.

## Current screenshot set

Use the eight 3840 × 2160 PNGs in `app-store-assets/release-1.1-9/`, in filename
order. Replace the whole 1.0 set, which says "9 artists". They wrap fresh screenshots of the current app in a coordinated paper,
ink, and gold presentation. Images elsewhere in `app-store-assets/` are historical
and must not be mixed into this set. To retake them, run the
**CI** workflow with `release_check` and download `app-store-screenshots`.

1. `01-living-gallery.png` — actual home and daily free artwork
2. `02-great-art.png` — Botticelli in full screen
3. `03-the-artists.png` — artist browsing
4. `04-live-paintings.png` — Church in Live mode
5. `05-ambient-scenes.png` — Aurora ambient scene
6. `06-masterpieces.png` — Michelangelo in full screen
7. `07-quiet-moments.png` — Hokusai in full screen
8. `08-lifetime.png` — lifetime purchase and restore screen

The In-App Purchase is already live and unchanged, so its review screenshot
stays as it is.

## App Information

- Name: **Gallery Glow**
- Subtitle: **Classic art on your TV**
- Primary category: **Entertainment**; secondary: **Lifestyle**
- App price: **Free**, with an optional non-consumable purchase
- App Privacy (changed in 1.1, and must be published before submitting): **Yes, we collect data** → **Location → Coarse Location** → used for **App Functionality** → **not** linked to the user's identity → **not** used for tracking. Nothing else is collected. MET Norway logs the rounded coordinates, so Apple counts this as collection even though it is optional. This matches `PrivacyInfo.xcprivacy` and the [privacy policy](../docs/privacy.html).
- Copyright: **2026 Youssef Chouay**
- Platform: **Apple TV, tvOS 18 or later**

## Promotional text

Turn your Apple TV into a quiet gallery. A different painting is free every day. Unlock every artwork and five ambient scenes with one lifetime purchase.

## Description

A space for art. A moment for you.

Gallery Glow turns your Apple TV into a private gallery of classic paintings and
gently animated color. Give your biggest screen something beautiful to show.

START WITH TODAY
Browse the collection freely. Enjoy the Painting of the Day in full screen at no
cost, with a different work selected each day.

EXPLORE THE COLLECTION
Discover 21 works by 20 artists, from Botticelli, Michelangelo, and Monet to
Hokusai, Hiroshige, Morisot, Homer, and Bierstadt. Browse by artist, revisit your
favorites in Recently Viewed, and open artwork directly from Apple TV's Top Shelf.

BRING A PAINTING TO LIFE
Press Right on the remote for Live: water moves, light follows the time of day, and
you choose clear skies, overcast, or rain. Press Left for the original, untouched.

CHANGE THE ATMOSPHERE
Choose from five animated ambient scenes: Ocean Blue, Sunrise Gold, Aurora,
Pink Orange, and Magenta Purple. Pause and resume using your Apple TV remote.

ONE PURCHASE. YOURS TO KEEP.
Gallery Glow Lifetime unlocks every painting on any day, every ambient scene,
and future additions to the collection. It is a single purchase, with no
subscription. Restore your access with the same Apple Account.

MADE FOR A QUIETER SCREEN
Light and dark appearance. No ads, analytics, or app account. Artwork is bundled
with the app, ready to view on your Apple TV.

Explore Gallery Glow: https://yssf-c.github.io/Gallery-Glow/
Help and contact: https://yssf-c.github.io/Gallery-Glow/support.html

## Keywords

art,paintings,monet,hopper,museum,ambient,screensaver,frame tv,relax,classic,gradient,apple tv

## What's new

Twelve new works join the collection, including Hokusai's Fine Wind, Clear Weather
("Red Fuji"), Bierstadt's Among the Sierra Nevada, Morisot's The Harbor at
Lorient, and a second Monet.
Lifetime owners get them all at no extra cost.

Press Right on the remote while viewing a painting to bring it gently to life, and
Down to change its weather. Press Left for the original.

Paintings load faster, ambient scenes move more smoothly, and opening artwork from
the Top Shelf is smoother for lifetime owners.

The app also has a new icon, inspired by Monet's wheatstacks.

## In-app purchase

- Reference/display name: **Gallery Glow Lifetime**
- Product ID: `galleryglow.lifetime.v2`
- Apple ID: `6821757736`
- Type: **Non-Consumable**
- Description: **Full-screen art, ambient scenes and future additions.**
- Configured base price: **US$9.99**; the app displays Apple's localized price
- Family Sharing: **Off**; only advertise it if enabled for the product
- Historical product: `galleryglow.lifetime`, still honored for verified owners

The supplied October 13 account screenshot shows the Paid Apps Agreement,
banking, tax forms, and compliance sections as **Active**. The previous
“Pending User Info” note is obsolete. Account readiness alone does not verify an
actual sandbox purchase or establish product approval.

## App Review notes

Browsing the collection and artist pages is free. Full-screen playback of the
current Painting of the Day is free from every entry point, including Top Shelf.
The free work rotates by local calendar date. A viewing session already admitted
for free can finish uninterrupted. No app account or sign-in is required.

On the home screen, select **Explore lifetime** in the upper-right corner, or
select another painting or any ambient scene. Select **Unlock lifetime** to open
Apple's purchase confirmation. The price is supplied by the App Store.

This is a non-consumable, not a subscription. It unlocks all paintings on any day,
ambient scenes, and future collection additions. **Restore Purchase** appears
beside **Keep browsing**. If the paywall was opened for an artwork, a successful
purchase or restore continues to that artwork. Back/Menu returns to browsing.
Owners see **Your lifetime pass** on the home screen.

While viewing a painting, press Right for the optional Live version and Left for the
original. In Live, Down changes the weather. Location is optional and requested only
after the viewer selects **Use Local Weather**; everything else works without it.

This update adds artwork, Live paintings, and faster loading. The purchase, its price, and its entry
points are the same as in version 1.0.

## Before App Review submission

Archive and upload from a clean checkout of `main`, in Xcode or with:

```sh
xcodebuild archive -project 'Gallery Glow.xcodeproj' -scheme 'Gallery Glow' \
  -configuration Release -destination 'generic/platform=tvOS' \
  -archivePath artifacts/release-1.1-9/Gallery-Glow-1.1-9.xcarchive -allowProvisioningUpdates
xcodebuild -exportArchive -archivePath artifacts/release-1.1-9/Gallery-Glow-1.1-9.xcarchive \
  -exportOptionsPlist Tools/Release/ExportOptions.plist \
  -exportPath artifacts/release-1.1-9/export -allowProvisioningUpdates
```

`ExportOptions.plist` only writes the IPA. Upload it with Transporter, or change
`destination` to `upload` for that run.

Create version 1.1 in App Store Connect, select the processed build 9, save the
copy above, and verify purchase, cancellation, relaunch, and restoration through
TestFlight on Apple TV. An owner updating from 1.0 must stay unlocked. Local StoreKit tests
exercise the implementation but do not validate the App Store Connect product.

The website in `docs/` publishes on merge, so hold its changes until the new version is
on the App Store. For a release that changes the collection, retake the home screenshot
and run `node Tools/Anatomy/build.mjs --audit` on a Mac to update the interactive
diagram, so its daily painting matches the app people have.

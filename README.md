# Gallery Glow

Classic art and ambient scenes for Apple TV. A space for art. A moment for you.

[App Store](https://apps.apple.com/app/id6779811163) · [Website](https://yssf-c.github.io/Gallery-Glow/) · [Support](https://yssf-c.github.io/Gallery-Glow/support.html) · [Contact](https://youssefchouay.com) · [Privacy](https://yssf-c.github.io/Gallery-Glow/privacy.html)

![Gallery Glow: great art, right at home](docs/assets/gallery-glow-social.jpg)

Browse great artists, enjoy a different daily painting in full screen for free,
and make the whole collection yours with Gallery Glow Lifetime. One purchase
unlocks every artwork, five animated ambient scenes, and future gallery additions.
No subscription, ads, analytics, or app account.

SwiftUI · tvOS 18+ · Light and dark appearance · Apple TV Top Shelf · StoreKit 2

![The current Apple TV app](docs/assets/gallery-home.jpg)

## Viewing timer

Choose **Timer** at the top of the gallery and pick 15 minutes, 30 minutes,
1 hour or 2 hours. It starts when the next painting, exhibition or ambient
scene opens. Browsing and checkout take no time off it. The timer keeps
running while an exhibition is paused or you look closer at a detail.

When the time is up, Gallery Glow returns to the gallery and Apple TV can
resume its normal idle behavior. The timer is good for one viewing. Leaving
early clears it. To change your mind before starting, select the time in the
header and choose **Turn off timer**.

## Exhibitions

The Lifetime pass includes four looping exhibitions. **After the sun** follows
evening light into Hopper’s diner. **A gathering wind** begins with a becalmed
ship. **Into the distance** asks you to find tiny figures in wide landscapes.
**Dark to light** moves through the whole collection by measured brightness,
then returns by a different route.

Choose a show and let it play. Left and Right step between works, even while
paused. Up hides or brings back the looking notes. Down changes the time per
work between 30 seconds, 1 minute, 5 minutes and 15 minutes. Play/Pause stops
or resumes the walk. Back returns to the gallery. During automatic changes,
colors sampled from the next painting fill the screen briefly. Reduce Motion
skips this transition. Tours use the original still artworks, work offline,
and leave Recently Viewed and the daily free painting alone.

## A closer look

Press Select in any painting or exhibition to look closely at one detail chosen
for that work. Find the silver fish on the floor of Homer’s boat, for example,
or the red bird in Post’s papaya tree. A short note fades away to leave the
whole screen clear. Select again or press Back to return to the full composition. A detail has
its own note even when the exhibition guide is hidden. An exhibition
waits for you while you look, then returns to its previous play or pause state.
Play/Pause during a detail resumes the exhibition. Reduce Motion skips the zoom.

## Where is this?

A small piece of a painting sits in a loupe, with a clue. Choose the painting it
came from, then carry the loupe across the whole work to the same place. The
answer tells you what is worth seeing there, and where to look next time. The 32
details cover all 21 paintings.

**Today’s detail** is free and always comes from the Painting of the Day. **The
whole casebook** is part of the Lifetime pass. Swipe or press the arrows to move,
Select to choose or check, and Play/Pause for a hint. Back returns to the gallery.
There is no clock, no score and no sound. The app remembers which details you
found, on your Apple TV only.

Eight of the details can be [played on the website](docs/where.html) with a mouse, a finger
or a keyboard, or printed for the table. See [Tools/Where](Tools/Where/README.md) to
add a case, or to pack the whole casebook as one file that works offline.

## Blank Canvas

Choose a painting and when it should be finished: in an hour, this evening (at eleven, or
in three hours when it is already late), all day (in twelve hours), or at a time you pick,
from 15 minutes to 24 hours from now. The screen starts as a bare canvas and fills in
stroke by stroke until the last ones settle into the artwork itself. The clock decides
where the painting is, so you can leave, watch something else and come back.

Right looks ahead and Left comes back. Play/Pause pauses, and the finish moves with it.
Down can finish the painting right away. With Reduce Motion, whole passages fade in
slowly instead. One painting is on the easel at a time, and the app asks before another
takes its place. When today’s painting is one of the eight, it is free to begin; the rest
are part of the Lifetime pass. A painting that has begun may always finish, after midnight
and after a refund. The screensaver starts as usual while you choose or after you pause.
The order of the strokes is imagined, not a record of how the artist worked. See
[Tools/Canvas](Tools/Canvas/README.md) to paint another one or to watch it in a browser.

## Viewing a painting

Press Right for Live or Left for Original. The viewer remembers the mode.
Down cycles Clear, Overcast and Rain in Live and then offers optional local
weather. Winter scenes use snow. Up shows the controls again. Play/Pause
toggles information and Back returns to the gallery. Reduce Motion keeps the
original still image. Both modes use the same full-screen artwork request.

The manual modes follow the Apple TV clock with sunrise at 06:00 and sunset
at 18:00. Local uses approximate seasonal daylight and transforms hourly
[MET Norway forecasts](https://api.met.no/weatherapi/locationforecast/2.0/)
into visual effects under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
See the [privacy policy](docs/privacy.html) for data sharing.

Edit [profiles.json](Tools/LivingArt/profiles.json) in full-image coordinates
and run `python3 Tools/LivingArt/generate.py` with Pillow to regenerate masks.

## Follow a color

[atlas.html](docs/atlas.html) lays out the 84 colors sampled from the collection.
Choose one and it becomes a wall for its painting, beside the painting whose own
color comes closest. Follow it from there and one color can lead through all 21.
You can also start with a photo of a room, a flower or a fabric, or with a color
code, and find the paintings that go with it. The photo is read in the browser and
is never sent, saved or put in a link.
The page is static, works without scripts, and only uses images the website
already published. See [Tools/Atlas](Tools/Atlas/README.md) to regenerate it.

## Run and test

On Linux or macOS with Swift 6.2 or newer, `bash Tools/test-core.sh` checks
the catalog, exhibition controls, viewing timer and lighting transitions
without launching a simulator. To check a timer against the real clock, run
`swiftc 'Gallery Glow/ViewingTimer.swift' Tools/TimerWalk.swift -o /tmp/TimerWalk`
and then `/tmp/TimerWalk 15`. This takes 15 minutes.

Open `Gallery Glow.xcodeproj` in a current Xcode with the tvOS platform and
Metal toolchain (`xcodebuild -downloadComponent MetalToolchain` on Xcode 26+)
installed. Select the **Gallery Glow** scheme and an Apple TV simulator or
paired Apple TV.

The Debug scheme uses `Gallery GlowTests/GalleryGlow.storekit` for local purchase
testing. To test App Store Connect products from Xcode, set **Edit Scheme → Run →
Options → StoreKit Configuration → None** and use a Sandbox Apple Account.
TestFlight uses Apple's sandbox automatically; test purchases do not charge you.
The current non-consumable ID is `galleryglow.lifetime.v2`. Verified ownership of
the historical `galleryglow.lifetime` product remains supported.

See [CONTRIBUTING.md](CONTRIBUTING.md) for CI, local validation, and review rules.
All changes go through PRs. `yssf-c` must approve other authors' current changes;
his own PRs need no approval. All PRs still need passing checks.

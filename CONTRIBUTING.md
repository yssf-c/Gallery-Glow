# Contributing

Start a branch and open a pull request against `main`. Direct pushes, force
pushes, and deleting `main` are disabled, including for administrators.

Every PR must pass **Repository checks** and **tvOS tests**, resolve its review
conversations, and be up to date with `main`. This includes PRs by `yssf-c`.

`yssf-c` can merge without an approval. Everyone else needs an approval from
`yssf-c`, and pushing another commit dismisses it.

GitHub enforces this with two rulesets on `main`. `.github/main-ruleset.json` has no
exceptions. `.github/owner-approval-ruleset.json` requires a review from the code
owner in `.github/CODEOWNERS` and exempts repository admins. `yssf-c` is the only
admin. The JSON files are copies; editing them does not change the rules on GitHub.

## Portable checks

Run `Tools/test-core.sh` with Swift 6.2 or newer on Linux or Mac to exercise
exhibition curation, remote stepping and weather transitions. The script builds
the app’s Foundation files and the matching Swift Testing suites in a temporary
package. It also checks the cases and rules of “Where is this?” and the stroke files
and clock of Blank Canvas. After editing
`Cases.json`, run `node Tools/Where/build.mjs` to update the website.
The tvOS tests below cover rendering, focus and purchase behavior.

After changing the artwork, use `python3 Tools/Art/pigments.py` with Pillow
to regenerate the exhibition colors. Run `python3 Tools/Art/pigments.py --check`
and `python3 -m unittest Tools/Art/test_pigments.py` to verify the results.

## Local validation

```sh
python3 Tools/Release/validate.py
node --test Tools/Anatomy/model.test.mjs Tools/Atlas/*.test.mjs Tools/Where/*.test.mjs Tools/Canvas/*.test.mjs
xcodebuild test -project 'Gallery Glow.xcodeproj' -scheme 'Gallery Glow' \
  -destination 'platform=tvOS Simulator,name=Apple TV 4K (3rd generation)' \
  -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=-
```

Use a current Xcode with the tvOS simulator and Metal toolchain
(`xcodebuild -downloadComponent MetalToolchain` on Xcode 26+) installed. CI compiles the simulator
app to run tests; it does not perform a separate hardware Release build.
Purchase and appearance tests exercise the real remote-driven UI;
StoreKit integration tests cover purchases, Ask to Buy, historical ownership,
relaunch, and refunds. Live App Store sandbox verification remains a release step.

CI pins Xcode and tvOS 26.2. The runner's 26.5 StoreKit daemon rejected test
configuration with `SKInternalErrorDomain Code=3` and `notEntitled`, matching the
[Apple-tracked simulator issue](https://developer.apple.com/forums/thread/826971).
The full StoreKit suite stays enabled. Revalidate it before updating the runtime
pin; local release validation also runs on tvOS 27. CI opens Simulator explicitly
so remote focus and accessibility have an active display.

No CI suite can guarantee that changes never break behavior. Include screenshots
for visual work and reproduce the affected flow on Apple TV before release.

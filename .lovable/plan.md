# Installable mobile app

## Result
Make **Soberania Financeira** available from a home-screen icon on supported iPhones and Android phones, opening in its own app-style window. Keep the existing website, accounts and financial data unchanged.

## Scope
1. Add home-screen app information using the existing name, **Soberania Financeira**, with **Finanças** as the short label.
2. Create matching, legible app icons for Android and iPhone, including a version suitable for Android icon cropping.
3. Connect the icons and app information to the website, and replace the template browser title and description with the app’s identity.
4. Use the app’s existing colours for the launch background and browser theme.
5. Keep the existing sign-in and navigation. The icon will open the app’s normal entry page, with protected pages still requiring sign-in.

## Limits
- Internet access remains required; offline use is not included.
- No App Store or Google Play submission, native phone integration or push notifications.
- Installation is performed from the published website; browser installation prompts vary by phone.

## Verification
- Check that the app information and every icon load correctly and use valid sizes and paths.
- Check the published entry address and sign-in redirects remain compatible with opening from the home screen.
- Test the website at iPhone and Android screen sizes and verify the signed-in experience using a test account.
- Actual home-screen installation and standalone launch must be confirmed on a physical phone; browser simulation cannot fully verify those steps.

## Technical details
- Add `public/manifest.webmanifest` with stable `id`, `start_url` and `scope`, `display: "standalone"`, app names, theme/background colours and icon entries.
- Add 192 × 192 and 512 × 512 Android icons, a maskable icon and a 180 × 180 Apple touch icon.
- Update `index.html` with the manifest link, mobile icon links, theme colour and matching app-specific title, description and social metadata. Keep the document language consistent with the Portuguese application.
- Do not add a service worker, offline caching, PWA dependencies, automatic reloads or version polling.

## After publishing
Open the published app in Safari on iPhone and choose **Share → Add to Home Screen**. On Android, use the browser menu’s **Install app** or **Add to Home screen** option, where available.

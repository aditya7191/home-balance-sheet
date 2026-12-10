# Firebase backend (project hbs-family-7191)

- `firestore.rules` - security rules (only family members read/write entries; joining needs the invite code)
- `rules.test.js` - emulator test (57 cases). Run: `firebase emulators:exec --only firestore --project hbs-test "node rules.test.js"` (needs Java, `@firebase/rules-unit-testing`, `firebase`)
- `../src/cloud.js` is bundled into `../firebase-bundle.js`:
  `npm i firebase esbuild && esbuild src/cloud.js --bundle --minify --format=iife --target=es2018 --outfile=firebase-bundle.js`

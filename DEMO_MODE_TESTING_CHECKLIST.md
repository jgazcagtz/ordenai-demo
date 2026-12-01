# 🧪 Demo Mode Testing Checklist

## ✅ Testing the Chatbot Demo Fix

Follow these steps to verify that each demo user gets their own personal chatbot session:

---

## Test 1: Single Browser - Personal Demo

### Steps:
1. Open browser in **incognito/private** mode
2. Navigate to `/build-chatbot` (without logging in)
3. Configure chatbot:
   - Change restaurant name to "Test Restaurant A"
   - Change primary color
   - Set WhatsApp number
   - Add a custom welcome message
4. Click "Save Locally" button
5. Add some products
6. Close the incognito window
7. Open a **new** incognito window
8. Navigate to `/build-chatbot` again

### ✅ Expected Results:
- New session should have a **fresh/empty** demo
- Should NOT see "Test Restaurant A" configuration
- Should be a completely new demo

### ❌ Old Behavior (Bug):
- Would see "Test Restaurant A" from previous session
- All demos shared the same data

---

## Test 2: Multiple Browsers - Isolation

### Steps:
1. Open **Chrome** (incognito)
   - Go to `/build-chatbot`
   - Name: "Chrome Restaurant"
   - Color: Red (#ff0000)
   - Add products: Pizza, Pasta

2. Open **Firefox** (private)
   - Go to `/build-chatbot`
   - Name: "Firefox Burger Joint"
   - Color: Blue (#0000ff)
   - Add products: Burger, Fries

3. Open **Safari** (private)
   - Go to `/build-chatbot`
   - Name: "Safari Cafe"
   - Color: Green (#00ff00)
   - Add products: Coffee, Cake

### ✅ Expected Results:
- Each browser shows ONLY its own configuration
- Chrome: "Chrome Restaurant" (red)
- Firefox: "Firefox Burger Joint" (blue)
- Safari: "Safari Cafe" (green)
- No cross-contamination

### ❌ Old Behavior (Bug):
- All browsers would show the same data
- Last saved config wins

---

## Test 3: Demo Persistence (Same Browser)

### Steps:
1. Open browser (regular mode, not incognito)
2. Go to `/build-chatbot`
3. Create configuration: "My Demo Restaurant"
4. Add products
5. Train with website
6. **Close browser completely**
7. **Reopen browser**
8. Go to `/build-chatbot`

### ✅ Expected Results:
- Demo configuration is still there
- "My Demo Restaurant" name preserved
- Products still visible
- Training data intact
- **localStorage persists across browser restarts**

---

## Test 4: Demo to Signup Migration

### Steps:
1. Open browser (incognito)
2. Go to `/build-chatbot` (not logged in)
3. Create detailed configuration:
   - Restaurant name: "Demo Pizza"
   - Colors, WhatsApp, payment methods
   - Add 5+ products
   - Train with website
4. Click "Save to Cloud" button
   - Should show **signup prompt**
5. Click "Sign Up"
6. Complete signup process
7. After login, check chatbot page

### ✅ Expected Results:
- Demo config automatically migrated to user account
- All settings preserved
- All products preserved
- Training data preserved
- `localStorage.demo_chatbot_config` cleared
- `localStorage.demo_session_id` cleared
- `localStorage.demo_products` cleared
- User now has full cloud features

---

## Test 5: Logged-in User (No LocalStorage)

### Steps:
1. Sign up / Log in
2. Go to chatbot builder
3. Create configuration
4. Save changes
5. Open browser DevTools → Application → LocalStorage
6. Check for `demo_` keys

### ✅ Expected Results:
- NO `demo_chatbot_config` key
- NO `demo_session_id` key
- NO `demo_products` key
- All data in Firebase
- Can access from multiple devices

---

## Test 6: Save Locally Button (Demo)

### Steps:
1. Open incognito browser
2. Go to `/build-chatbot`
3. Make changes to configuration
4. Click "**Save Locally**" button

### ✅ Expected Results:
- Shows success message
- `savedLocally` state briefly shows true
- Data saved to `localStorage.demo_chatbot_config`
- NO Firebase calls
- Works offline

---

## Test 7: Save to Cloud Button (Demo)

### Steps:
1. Open incognito browser
2. Go to `/build-chatbot` (not logged in)
3. Make changes
4. Click "**Save to Cloud**" button

### ✅ Expected Results:
- Shows **signup prompt modal**
- Message: "Sign up to save to cloud"
- Provides link/button to signup page
- Does NOT save to Firebase

---

## Test 8: Products in Demo Mode

### Steps:
1. Open incognito browser
2. Go to `/build-chatbot`
3. Switch to "Products" tab
4. Add several products
5. Check `localStorage.demo_products`
6. Refresh page
7. Check products are still there

### ✅ Expected Results:
- Products saved to localStorage
- NOT saved to Firebase
- Persist across page refreshes
- Cleared when migrating to logged-in user

---

## Test 9: Website Training in Demo

### Steps:
1. Open incognito browser
2. Go to `/build-chatbot`
3. Switch to "Training" tab
4. Enter website URL
5. Click "Train"
6. Check `localStorage.demo_chatbot_config`

### ✅ Expected Results:
- Training data in localStorage
- Restaurant info extracted
- NOT saved to Firebase
- Preserved in demo config

---

## Test 10: Session ID Uniqueness

### Steps:
1. Open DevTools → Console
2. Run: `localStorage.getItem('demo_session_id')`
3. Note the ID
4. Clear localStorage
5. Refresh page
6. Check session ID again

### ✅ Expected Results:
- First time: Generates new ID like `demo-1732556789-xyz456`
- After clear: Generates DIFFERENT ID
- Each session is unique

---

## Verification Checklist

### localStorage Keys to Check:

**For Demo Users:**
- ✅ `demo_session_id` - Present
- ✅ `demo_chatbot_config` - Present
- ✅ `demo_products` - Present (if products added)
- ❌ `temp_chatbot_config` - Should NOT exist

**For Logged-in Users:**
- ❌ `demo_session_id` - Should NOT exist (or cleaned up)
- ❌ `demo_chatbot_config` - Should NOT exist (or cleaned up)
- ❌ `demo_products` - Should NOT exist (or cleaned up)

### Firebase Check:

**Open Firebase Console → Firestore:**

**Demo Users:**
- ❌ Should NOT create documents with `demo-{timestamp}-{random}` IDs
- ❌ Should NOT write to `chatbotConfigs` collection
- ❌ Should NOT write to `products` collection

**Logged-in Users:**
- ✅ Should create document with `user.uid` in `chatbotConfigs`
- ✅ Should write products with `restaurantId: user.uid`

---

## Bug Indicators

### 🚨 If You See These, Something is Wrong:

1. **Cross-contamination:**
   - Different browsers showing same demo data

2. **Firebase pollution:**
   - `demo-{timestamp}-{random}` documents in Firestore
   - Multiple demo documents accumulating

3. **Lost data:**
   - Demo config not preserved on signup
   - Products disappearing after migration

4. **Old keys:**
   - `temp_chatbot_config` still in localStorage

5. **No isolation:**
   - Closing and reopening shows different user's demo

---

## Success Criteria

### ✅ All Tests Pass When:

1. Each browser has its own isolated demo
2. Demo data stays in localStorage only
3. No Firebase writes for demo users
4. Demos persist across browser restarts (same browser)
5. Signup migration works seamlessly
6. Logged-in users use Firebase exclusively
7. Clean separation between demo and authenticated modes
8. No old `temp_chatbot_config` keys exist

---

## Manual Firebase Cleanup (If Needed)

If you find demo documents polluting Firebase:

```javascript
// In Firebase Console → Firestore → chatbotConfigs
// Delete any documents where:
// - id starts with 'demo-'
// - id is 'demo-restaurant'
```

---

## Automated Testing Commands

```bash
# Clear all demo data (in browser console)
localStorage.clear();

# Check demo session ID
console.log(localStorage.getItem('demo_session_id'));

# Check demo config
console.log(JSON.parse(localStorage.getItem('demo_chatbot_config') || '{}'));

# Check demo products
console.log(JSON.parse(localStorage.getItem('demo_products') || '[]'));
```

---

## Expected Console Output (Demo Mode)

```javascript
// On first visit
"Generated new demo session ID: demo-1732556789-xyz456"

// On save
"Demo config saved to localStorage"

// On signup migration
"Migrating demo config to user account..."
"Migration complete! Cleaning up localStorage..."
```

---

## Browser DevTools Inspection

### Application Tab → Local Storage:

**Demo User:**
```
demo_session_id: "demo-1732556789-xyz456"
demo_chatbot_config: "{...}"
demo_products: "[...]"
```

**Logged-in User:**
```
(demo keys should be absent or empty)
```

---

**Testing Status:** ⏳ Ready to Test  
**Date:** November 25, 2025  
**Fix Version:** Demo Isolation v1.0


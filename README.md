# Display name edit — three candidates (osn#2624)

Rendered in Chromium from Musubi's own components and `App.css` (Vitest browser tier), on Settings → Profile. Copy shown: button "Edit name", field "Display name", hint "Shown with your handle. Leave it empty to show your handle alone.", Save → "Saving…", refusal "Couldn't save your display name. Check the details you entered and try again.", toast "Display name updated".

Tappable version: [design/prototype.html](design/prototype.html) — download and open; keys 1–3 switch, the first Save is refused, the next saves.

## A. In place — the name edits where it is shown (the passkey rename's pattern)

<table>
<tr>
<th>Phone: idle</th>
<th>Editing</th>
<th>Refused</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-1-idle-390-light.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-2-editing-390-light.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-4-refused-390-light.png" width="360"></td>
</tr>
<tr>
<th>Phone, dark: saving</th>
<th>Refused</th>
<th>Saved</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-3-saving-390-dark.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-4-refused-390-dark.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-5-saved-390-dark.png" width="360"></td>
</tr>
</table>

<table>
<tr>
<th>Desktop: idle</th>
<th>Editing</th>
<th>Saved</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-1-idle-1440-light.png" width="480"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-2-editing-1440-light.png" width="480"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/inplace-5-saved-1440-light.png" width="480"></td>
</tr>
</table>

## B. Form field — a Display name field above Handle, always open, Save under it

<table>
<tr>
<th>Phone: idle</th>
<th>Editing</th>
<th>Refused</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-1-idle-390-light.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-2-editing-390-light.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-4-refused-390-light.png" width="360"></td>
</tr>
<tr>
<th>Phone, dark: saving</th>
<th>Refused</th>
<th>Saved</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-3-saving-390-dark.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-4-refused-390-dark.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-5-saved-390-dark.png" width="360"></td>
</tr>
</table>

<table>
<tr>
<th>Desktop: idle</th>
<th>Editing</th>
<th>Saved</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-1-idle-1440-light.png" width="480"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-2-editing-1440-light.png" width="480"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/field-5-saved-1440-light.png" width="480"></td>
</tr>
</table>

## C. Sheet — Edit name opens the app's dialog (the organisation edit's pattern)

<table>
<tr>
<th>Phone: idle</th>
<th>Editing</th>
<th>Refused</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-1-idle-390-light.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-2-editing-390-light.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-4-refused-390-light.png" width="360"></td>
</tr>
<tr>
<th>Phone, dark: saving</th>
<th>Refused</th>
<th>Saved</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-3-saving-390-dark.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-4-refused-390-dark.png" width="360"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-5-saved-390-dark.png" width="360"></td>
</tr>
</table>

<table>
<tr>
<th>Desktop: idle</th>
<th>Editing</th>
<th>Saved</th>
</tr>
<tr>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-1-idle-1440-light.png" width="480"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-2-editing-1440-light.png" width="480"></td>
<td><img src="https://github.com/englishstreetventures/osn/raw/assets/feat-musubi-display-name-edit/design/sheet-5-saved-1440-light.png" width="480"></td>
</tr>
</table>

# Shape Coordinates to Excel

Export the position and size of every layer in a Figma design to a spreadsheet.

There are two ways to use it:

| | Best for | Output |
|---|---|---|
| [Figma plugin](https://www.figma.com/community/plugin/1692837626369334200) | Working inside Figma, in the browser or desktop app | CSV |
| Python script | Exporting a whole file from its link | XLSX and XML |

## What you get

One row per layer: screen, parent frame, layer name, type, X, Y, width, height and node ID. The Python script also adds the page name.

- X and Y are measured from the nearest parent frame, like Figma's Design panel. Groups are skipped.
- Rotated layers use the X and Y of their outer box, and their own width and height.
- Top-level frames show 0, 0.
- Hidden layers are left out.

## Use the plugin

1. Open the [plugin page](https://www.figma.com/community/plugin/1692837626369334200) and open it in your design file.
2. Select one or more frames, or nothing for the whole page.
3. Tick **Include all nested layers** if you need every small shape.
4. Click **Run**, then **Download CSV** or **Copy**.

The plugin works offline and sends no data anywhere.

To run it from this repo, open the Figma desktop app and choose **Plugins > Development > Import plugin from manifest**, then select `plugin/manifest.json`.

## Use the Python script

It needs Python 3 and nothing else.

1. In Figma, go to **Settings > Security > Personal access tokens** and create a token with **File content: Read-only**.
2. Run:

   ```
   python3 script/figma_export.py
   ```

   On Windows, use `py script\figma_export.py`.
3. Paste the file link, paste the token, and choose whether to include nested layers.

The script saves `figma_export.xlsx` and `figma_export.xml` in your home folder. It never saves the token.

## Known limitation

If a layer name starts with `=`, Excel can treat it as a formula when it opens the plugin's CSV.

## Authors

- Kavya Arunkumar ([@kavyaarunkumar006-aru](https://github.com/kavyaarunkumar006-aru))
- Moksha L S ([@mokshalakkur24](https://github.com/mokshalakkur24))

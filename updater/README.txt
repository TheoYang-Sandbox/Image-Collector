Page Image Collector for Windows

Chrome cannot load this updater folder. It contains only installer scripts.
Extract this folder and keep it outside the extension directory.
If Windows marks the ZIP as downloaded, review the scripts and use Properties > Unblock
on the trusted ZIP before extracting. These scripts are unsigned.

New install: Open Stable.bat. It offers GitHub CLI setup and browser sign-in.
Use an account with read access to TheoYang-Sandbox/Image-Collector.
In chrome://extensions enable Developer mode and choose Load unpacked.
Select the folder containing manifest.json and background.js, normally
%LOCALAPPDATA%\Page Image Collector\Extension.

Already using the unpacked 2.x beta? Open Use existing folder.bat first.
Paste the existing extension folder containing manifest.json. Only dedicated
2.x folders are supported. Keep your current Chrome profile and extension ID.
For 1.x, export and keep the old installation separately.

Later: Finish captures, close Library, open Update.bat, then click Reload in
chrome://extensions and refresh open source pages. Never uninstall to update.
Development.bat and Stable.bat switch channels on successful install.
Development is the beta default. Stable follows main.
Rollback.bat swaps back to the previous extension files offline. This does
not roll back browser data. Keep exports of important collections.

const enableActionPanel = async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({
      openPanelOnActionClick: true
    });
  } catch (error) {
    console.error("Unable to enable side panel action behavior.", error);
  }
};

chrome.runtime.onInstalled.addListener(() => {
  enableActionPanel();
});

enableActionPanel();

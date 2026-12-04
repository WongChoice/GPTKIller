const token = document.getElementById("token");
const autoOpen = document.getElementById("autoOpen");
const status = document.getElementById("status");
chrome.storage.local.get({ token: "", autoOpen: true }, values => {
  token.value = values.token;
  autoOpen.checked = values.autoOpen;
});
document.getElementById("save").addEventListener("click", async () => {
  await chrome.storage.local.set({ token: token.value.trim(), autoOpen: autoOpen.checked });
  status.textContent = "Settings saved. You can close this tab.";
});

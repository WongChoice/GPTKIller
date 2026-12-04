const state = document.getElementById("state");
chrome.runtime.sendMessage({ type: "PING" }, result => {
  state.textContent = result?.ok ? "Connected to local server." : (result?.error || "Not connected.");
});
document.getElementById("check").addEventListener("click", () => {
  state.textContent = "Checking queue…";
  chrome.runtime.sendMessage({ type: "CHECK_NOW" }, result => {
    state.textContent = result?.job_id ? `Processing job ${result.job_id}` :
      result?.idle ? "No queued jobs." : (result?.error || "Check failed.");
  });
});
document.getElementById("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());

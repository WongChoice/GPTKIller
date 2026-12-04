const API = "http://127.0.0.1:8000";
let busy = false;

async function getSettings() {
  const values = await chrome.storage.local.get({ token: "", autoOpen: true });
  return values;
}

async function api(path, options = {}) {
  const { token } = await getSettings();
  if (!token) throw new Error("Bridge token is missing. Open extension settings and paste the token printed by server.py.");
  const response = await fetch(API + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Bridge-Token": token,
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Local server returned HTTP ${response.status}`);
  return data;
}

function urlForSite(site) {
  return site === "gemini" ? "https://gemini.google.com/app" : "https://chatgpt.com/";
}

async function findOrOpenTab(site, autoOpen) {
  const pattern = site === "gemini" ? "https://gemini.google.com/*" : "https://chatgpt.com/*";
  const tabs = await chrome.tabs.query({ url: pattern });
  if (tabs.length) {
    const tab = tabs.find(t => t.status === "complete") || tabs[0];
    return tab;
  }
  if (!autoOpen) throw new Error(`No ${site} tab found. Open ${urlForSite(site)} and sign in.`);
  return chrome.tabs.create({ url: urlForSite(site), active: true });
}

async function sendJobToTab(tab, job) {
  // The tab may need time to load and for its content script to attach.
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: "RUN_BRIDGE_JOB",
        job: { id: job.id, site: job.site, prompt: job.prompt }
      });
      if (!response?.ok) throw new Error(response?.error || "Content script failed");
      return response;
    } catch (err) {
      if (attempt === 29) throw new Error(`Could not communicate with ${job.site} tab: ${err.message}`);
      await new Promise(resolve => setTimeout(resolve, 1000));
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (!current) throw new Error("GPT tab was closed while waiting.");
    }
  }
}

async function processOneJob() {
  if (busy) return { ok: false, skipped: "worker busy" };
  busy = true;
  let job = null;
  try {
    const claimed = await api("/api/extension/claim", { method: "POST", body: "{}" });
    job = claimed.job;
    if (!job) return { ok: true, idle: true };

    const { autoOpen } = await getSettings();
    let tab = await findOrOpenTab(job.site, autoOpen);
    if (tab.status !== "complete") {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          chrome.tabs.onUpdated.removeListener(listener);
          reject(new Error("Timed out loading GPT website."));
        }, 90000);
        function listener(tabId, changeInfo) {
          if (tabId === tab.id && changeInfo.status === "complete") {
            clearTimeout(timeout);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        }
        chrome.tabs.onUpdated.addListener(listener);
      });
    }

    await sendJobToTab(tab, job);
    return { ok: true, job_id: job.id };
  } catch (err) {
    if (job?.id) {
      await api(`/api/jobs/${encodeURIComponent(job.id)}/complete`, {
        method: "POST",
        body: JSON.stringify({
          status: "failed",
          error: err.message || String(err),
          metadata: { stage: "extension_worker" }
        })
      }).catch(() => {});
    }
    return { ok: false, error: err.message || String(err) };
  } finally {
    busy = false;
  }
}

async function poll() {
  const { token } = await getSettings();
  if (!token) return;
  await processOneJob();
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "gpt-bridge-poll") poll();
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("gpt-bridge-poll", { periodInMinutes: 0.5 });
  poll();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("gpt-bridge-poll", { periodInMinutes: 0.5 });
  poll();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "CHECK_NOW") {
    processOneJob().then(sendResponse);
    return true;
  }
  if (message?.type === "DELIVER_RESULT") {
    api(`/api/jobs/${encodeURIComponent(message.jobId)}/complete`, {
      method: "POST",
      body: JSON.stringify(message.payload)
    }).then(data => sendResponse({ ok: true, data }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "PING") {
    api("/api/extension/health").then(data => sendResponse({ ok: true, data }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});

chrome.alarms.create("gpt-bridge-poll", { periodInMinutes: 0.5 });

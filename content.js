
let running = false;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function siteName() {
  return location.hostname.includes("gemini.google.com")
    ? "gemini"
    : "chatgpt";
}

// =====================================================
// FIND PROMPT EDITOR
// =====================================================

function findComposer(site) {
  if (site === "chatgpt") {
    return (
      document.querySelector("#prompt-textarea") ||
      document.querySelector('[data-testid="prompt-textarea"]') ||
      document.querySelector('div[contenteditable="true"][data-testid="prompt-textarea"]')
    );
  }

  // Gemini's current Quill-based editor
  return (
    document.querySelector(
      'rich-textarea .ql-editor[contenteditable="true"][aria-label="Enter a prompt for Gemini"]'
    ) ||
    document.querySelector(
      'rich-textarea .ql-editor[contenteditable="true"]'
    ) ||
    document.querySelector(
      'div.ql-editor[contenteditable="true"]'
    ) ||
    document.querySelector(
      '[contenteditable="true"][aria-label*="prompt" i]'
    ) ||
    document.querySelector(
      'textarea[aria-label*="prompt" i]'
    )
  );
}

// =====================================================
// INSERT PROMPT
// =====================================================

function enterPrompt(el, prompt) {
  if (!el) {
    throw new Error("Prompt editor was not found.");
  }

  el.focus();

  if (
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLInputElement
  ) {
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;

    const setter = Object.getOwnPropertyDescriptor(
      proto,
      "value"
    ).set;

    setter.call(el, prompt);

    el.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: prompt
    }));

    el.dispatchEvent(new Event("change", {
      bubbles: true
    }));

    return;
  }

  // Contenteditable editor: select all existing content.
  const selection = window.getSelection();
  const range = document.createRange();

  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);

  // Use browser editing command to insert text.
  const inserted = document.execCommand(
    "insertText",
    false,
    prompt
  );

  // Fallback if the editing command did not work.
  if (!inserted || !el.innerText.trim()) {
    el.replaceChildren();

    const paragraph = document.createElement("p");
    paragraph.textContent = prompt;
    el.appendChild(paragraph);
  }

  // Notify the editor that its content changed.
  el.dispatchEvent(new InputEvent("input", {
    bubbles: true,
    inputType: "insertText",
    data: prompt
  }));

  el.dispatchEvent(new Event("change", {
    bubbles: true
  }));

  // Verify that the prompt was inserted.
  if (!el.innerText.includes(prompt.slice(0, 30))) {
    throw new Error(
      "Prompt insertion failed. The website editor did not accept the text."
    );
  }
}

// =====================================================
// FIND SEND BUTTON
// =====================================================

function sendButton(site) {
  if (site === "chatgpt") {
    return (
      document.querySelector('button[data-testid="send-button"]') ||
      document.querySelector('button[aria-label="Send prompt"]') ||
      document.querySelector('button[aria-label="Send message"]')
    );
  }

  return (
    document.querySelector('button[aria-label="Send message"]') ||
    document.querySelector('button[aria-label*="Send" i]') ||
    document.querySelector('button[data-test-id*="send" i]') ||
    document.querySelector('button[data-testid*="send" i]') ||
    document.querySelector('button[mattooltip*="Send" i]')
  );
}

// =====================================================
// STOP BUTTON DETECTION
// =====================================================

function stopButtonExists(site) {
  if (site === "chatgpt") {
    return Boolean(
      document.querySelector('button[data-testid="stop-button"]') ||
      document.querySelector('button[aria-label*="Stop" i]')
    );
  }

  return Boolean(
    document.querySelector('button[aria-label*="Stop" i]') ||
    document.querySelector('button[mattooltip*="Stop" i]') ||
    document.querySelector('button[data-test-id*="stop" i]')
  );
}

// =====================================================
// ASSISTANT RESPONSE DETECTION
// =====================================================

function assistantMessages(site) {
  if (site === "chatgpt") {
    return [
      ...document.querySelectorAll(
        '[data-message-author-role="assistant"]'
      )
    ];
  }

  const selectors = [
    "model-response .response-container",
    "model-response .model-response-text",
    "model-response",
    ".model-response-text",
    "message-content",
    ".response-content"
  ];

  for (const selector of selectors) {
    const found = [
      ...document.querySelectorAll(selector)
    ].filter(el => el.innerText?.trim());

    if (found.length) {
      return found;
    }
  }

  return [];
}

function latestAssistantText(site) {
  const nodes = assistantMessages(site);

  return nodes.at(-1)?.innerText?.trim() || "";
}

// =====================================================
// WAIT FOR RESPONSE
// =====================================================

async function waitForAnswer(
  site,
  previous,
  timeoutMs = 240000
) {
  const started = Date.now();

  let sawStop = false;
  let last = "";
  let stableAt = 0;
  let sawNewAnswer = false;

  while (Date.now() - started < timeoutMs) {
    const stop = stopButtonExists(site);
    const text = latestAssistantText(site);

    if (stop) {
      sawStop = true;
      stableAt = 0;
    }

    if (text && text !== previous) {
      sawNewAnswer = true;

      if (text !== last) {
        last = text;
        stableAt = Date.now();
      } else {
        const stableDuration = Date.now() - stableAt;

        // Wait until generation has stopped and text is stable.
        if (
          !stop &&
          stableDuration >= 2500 &&
          (sawStop || Date.now() - started > 7000)
        ) {
          return text;
        }
      }
    }

    await sleep(500);
  }

  if (sawNewAnswer && last) {
    return last;
  }

  throw new Error(
    "Timed out waiting for a new assistant response. Check the website tab, sign-in status, and response generation."
  );
}

// =====================================================
// SUBMIT PROMPT
// =====================================================

async function submitPrompt(site, composer) {
  await sleep(700);

  const button = sendButton(site);

  if (button && !button.disabled) {
    button.click();
    return;
  }

  // Enter fallback for editors without a detected send button.
  composer.focus();

  composer.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Enter",
    code: "Enter",
    bubbles: true,
    cancelable: true
  }));

  composer.dispatchEvent(new KeyboardEvent("keyup", {
    key: "Enter",
    code: "Enter",
    bubbles: true,
    cancelable: true
  }));

  await sleep(1000);

  // Detect whether the prompt is still in the editor.
  if (composer.innerText?.trim()) {
    throw new Error(
      "Could not find a working Send button. The prompt may still be in the editor."
    );
  }
}

// =====================================================
// RUN JOB
// =====================================================

async function runJob(job) {
  if (running) {
    throw new Error(
      "This browser tab is already processing another job."
    );
  }

  if (!job || !job.id || !job.prompt || !job.site) {
    throw new Error("Invalid job received from the local server.");
  }

  if (job.site !== siteName()) {
    throw new Error(
      "Job website does not match this browser tab."
    );
  }

  running = true;

  let payload;

  try {
    // Wait for the editor to become available.
    let composer = null;

    for (let attempt = 0; attempt < 20; attempt++) {
      composer = findComposer(job.site);

      if (composer) break;

      await sleep(500);
    }

    if (!composer) {
      throw new Error(
        `Could not locate the ${job.site} prompt editor. Refresh the tab and ensure you are signed in.`
      );
    }

    const previous = latestAssistantText(job.site);

    // Insert the prompt.
    enterPrompt(composer, job.prompt);

    await sleep(700);

    // Submit it.
    await submitPrompt(job.site, composer);

    // Wait for the assistant response.
    const answer = await waitForAnswer(
      job.site,
      previous
    );

    payload = {
      status: "completed",
      response: answer,
      page_url: location.href,
      page_title: document.title,
      metadata: {
        site: job.site,
        captured_at: new Date().toISOString(),
        response_characters: answer.length
      }
    };

  } catch (error) {
    payload = {
      status: "failed",
      response: null,
      error: error.message || String(error),
      page_url: location.href,
      page_title: document.title,
      metadata: {
        site: job.site,
        stage: "content_script"
      }
    };

  } finally {
    running = false;
  }

  // Deliver result to the background service worker.
  const delivery = await chrome.runtime.sendMessage({
    type: "DELIVER_RESULT",
    jobId: job.id,
    payload
  });

  if (!delivery?.ok) {
    throw new Error(
      "Could not save result to local server: " +
      (delivery?.error || "unknown error")
    );
  }

  if (payload.status === "failed") {
    throw new Error(payload.error);
  }

  return {
    ok: true,
    job_id: job.id
  };
}

// =====================================================
// EXTENSION MESSAGE LISTENER
// =====================================================

chrome.runtime.onMessage.addListener(
  (message, sender, sendResponse) => {
    if (message?.type === "RUN_BRIDGE_JOB") {
      runJob(message.job)
        .then(sendResponse)
        .catch(error => {
          sendResponse({
            ok: false,
            error: error.message || String(error)
          });
        });

      return true;
    }
  }
);

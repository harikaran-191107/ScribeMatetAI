// PDF.js worker setup
pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// DOM Elements
const fileInput = document.getElementById('fileInput');
const dropzone = document.getElementById('dropzone');
const fileStatus = document.getElementById('fileStatus');
const extractedTextArea = document.getElementById('extractedText');
const playBtn = document.getElementById('playBtn');
const playSelectedBtn = document.getElementById('playSelectedBtn');
const pauseBtn = document.getElementById('pauseBtn');
const stopBtn = document.getElementById('stopBtn');
const speedRate = document.getElementById('speedRate');
const speedValue = document.getElementById('speedValue');
const voiceSelect = document.getElementById('voiceSelect');
const selectionStatus = document.getElementById('selectionStatus');

function resetWorkspace() {
  extractedTextArea.value = '';
  fileInput.value = '';
  fileStatus.textContent = '';
  fileStatus.style.display = 'none';
  selectionStatus.textContent = 'Highlight text to dictate specific section';
  selectionStatus.style.color = '#94a3b8';
}

resetWorkspace();
window.addEventListener('pageshow', resetWorkspace);

// Speech Synthesis State
let synth = window.speechSynthesis;
let currentUtterance = null;
let isSpeaking = false;
let playbackState = 'idle';
let currentSpeechText = '';
let currentSpeechIndex = 0;
let speechStartIndex = 0;
let speechStartedAt = 0;
let speechToken = 0;
let voices = [];
const extractionApiUrl = '/api/extract';

// Load Available System Voices
function loadVoices() {
  voices = synth.getVoices();
  voiceSelect.innerHTML = '';
  voices.forEach((voice, index) => {
    const option = document.createElement('option');
    option.value = index;
    option.textContent = `${voice.name} (${voice.lang})`;
    if (voice.lang.includes('en-IN') || voice.lang.includes('en-US')) {
      option.selected = true;
    }
    voiceSelect.appendChild(option);
  });
}
if (speechSynthesis.onvoiceschanged !== undefined) {
  speechSynthesis.onvoiceschanged = loadVoices;
}
loadVoices();

function updateSpeedLabel() {
  speedValue.textContent = `${Number(speedRate.value).toFixed(2)}x`;
}

function restartSpeechAtCurrentPosition() {
  if (playbackState !== 'speaking' || !currentSpeechText) {
    return;
  }

  const text = currentSpeechText;
  const index = getCurrentSpeechIndex();
  currentSpeechIndex = index;
  const restartToken = speechToken + 1;
  speechToken = restartToken;
  synth.cancel();
  setTimeout(() => {
    if (restartToken === speechToken && playbackState === 'speaking' && text === currentSpeechText) {
      speakFromPosition(text, index);
    }
  }, 0);
}

function getCurrentSpeechIndex() {
  if (!speechStartedAt || currentSpeechIndex > speechStartIndex) {
    return currentSpeechIndex;
  }

  const elapsedSeconds = (Date.now() - speechStartedAt) / 1000;
  const estimatedCharacters = Math.floor(
    elapsedSeconds * 12 * parseFloat(speedRate.value)
  );
  const estimatedIndex = Math.min(
    currentSpeechText.length - 1,
    speechStartIndex + estimatedCharacters
  );
  const word = currentSpeechText.slice(0, estimatedIndex + 1).match(/\S+$/);

  return word
    ? estimatedIndex + 1 - word[0].length
    : Math.max(speechStartIndex, estimatedIndex);
}

function changeSpeed(nextValue) {
  const minimum = Number(speedRate.min);
  const maximum = Number(speedRate.max);
  const step = Number(speedRate.step);
  const value = Math.min(maximum, Math.max(minimum, nextValue));
  speedRate.value = (Math.round(value / step) * step).toFixed(2);
  updateSpeedLabel();
  restartSpeechAtCurrentPosition();
}

speedRate.addEventListener('input', () => {
  updateSpeedLabel();
  restartSpeechAtCurrentPosition();
});
updateSpeedLabel();

// File Upload Triggers
dropzone.addEventListener('click', () => fileInput.click());

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.style.borderColor = '#38bdf8';
});

dropzone.addEventListener('dragleave', () => {
  dropzone.style.borderColor = '#334155';
});

dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.style.borderColor = '#334155';
  if (e.dataTransfer.files.length > 0) {
    handleFile(e.dataTransfer.files[0]);
  }
});

fileInput.addEventListener('change', (e) => {
  if (e.target.files.length > 0) {
    handleFile(e.target.files[0]);
  }
});

// Handle Document Extraction
async function handleFile(file) {
  fileStatus.style.display = 'inline-block';
  fileStatus.textContent = `Extracting from: ${file.name}...`;

  try {
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch(extractionApiUrl, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'The backend could not extract this file.');
    }

    const result = await response.json();
    extractedTextArea.value = result.text;
    fileStatus.textContent = `Loaded: ${file.name} ✅`;
  } catch (error) {
    fileStatus.textContent = `Backend unavailable: ${error.message} Falling back to browser extraction...`;
    console.error(error);

    try {
      const extension = file.name.split('.').pop().toLowerCase();
      if (extension === 'pdf') {
        extractedTextArea.value = await extractPdfText(file);
      } else if (extension === 'docx') {
        extractedTextArea.value = await extractDocxText(file);
      } else if (extension === 'txt') {
        extractedTextArea.value = await file.text();
      } else {
        throw new Error('Unsupported file type! Please upload .pdf, .docx or .txt');
      }
      fileStatus.textContent = `Loaded in browser: ${file.name} ✅`;
    } catch (fallbackError) {
      fileStatus.textContent = fallbackError.message;
      console.error(fallbackError);
    }
  }
}

// PDF Extractor
async function extractPdfText(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = '';

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items.map(item => item.str).join(' ');
    fullText += `--- Page ${i} ---\n` + pageText + '\n\n';
  }
  return fullText;
}

// DOCX Extractor
async function extractDocxText(file) {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
  return result.value;
}

// Punctuation enhancement helper (Makes pauses natural for commas & full stops)
function prepareTextForSpeech(text) {
  return text
    .replace(/,/g, ', ... ')
    .replace(/\./g, '. ..... ')
    .replace(/;/g, '; ... ')
    .replace(/:/g, ': ... ');
}

// Speak Function
function speakText(textToSpeak) {
  if (!textToSpeak.trim()) {
    alert('Please enter or select some text to dictate.');
    return;
  }

  synth.cancel();
  currentSpeechText = prepareTextForSpeech(textToSpeak);
  currentSpeechIndex = 0;
  speechToken += 1;
  speakFromPosition(currentSpeechText, 0);
}

function speakFromPosition(text, startIndex) {
  const token = speechToken;
  speechStartIndex = startIndex;
  speechStartedAt = Date.now();
  currentUtterance = new SpeechSynthesisUtterance(text.slice(startIndex));

  if (voices.length > 0) {
    currentUtterance.voice = voices[voiceSelect.value];
  }

  currentUtterance.rate = parseFloat(speedRate.value);

  currentUtterance.onboundary = (event) => {
    if (token === speechToken && typeof event.charIndex === 'number') {
      const boundaryIndex = startIndex + event.charIndex;
      const word = text.slice(0, boundaryIndex + 1).match(/\S+$/);
      currentSpeechIndex = word
        ? boundaryIndex + 1 - word[0].length
        : boundaryIndex;
      speechStartIndex = currentSpeechIndex;
      speechStartedAt = Date.now();
    }
  };

  currentUtterance.onend = () => {
    if (token !== speechToken) {
      return;
    }
    isSpeaking = false;
    playbackState = 'idle';
    currentSpeechIndex = currentSpeechText.length;
    playBtn.textContent = '▶ Play All';
  };

  currentUtterance.onerror = () => {
    if (token !== speechToken) {
      return;
    }
    isSpeaking = false;
    if (playbackState !== 'paused') {
      playbackState = 'idle';
      playBtn.textContent = '▶ Play All';
    }
  };

  synth.speak(currentUtterance);
  isSpeaking = true;
  playbackState = 'speaking';
  playBtn.textContent = '🔊 Dictating...';
}

function toggleSpeechPlayback(startWhenIdle = false) {
  if (playbackState === 'paused') {
    resumeSpeech();
    return;
  }

  if (playbackState === 'speaking') {
    pauseSpeech();
    return;
  }

  if (startWhenIdle) {
    speakText(extractedTextArea.value);
  }
}

function pauseSpeech() {
  if (playbackState !== 'speaking') {
    return;
  }

  playbackState = 'paused';
  synth.pause();
  playBtn.textContent = '▶ Resume';
}

function resumeSpeech() {
  if (playbackState !== 'paused') {
    return;
  }

  playbackState = 'speaking';
  synth.resume();
  playBtn.textContent = '🔊 Dictating...';

  const text = currentSpeechText;
  const index = currentSpeechIndex;
  setTimeout(() => {
    if (playbackState === 'speaking' && !synth.speaking && text === currentSpeechText) {
      speechToken += 1;
      speakFromPosition(text, index);
    }
  }, 250);
}

// Play Full Document
playBtn.addEventListener('click', () => {
  toggleSpeechPlayback(true);
});

// Play Selected Text Only
playSelectedBtn.addEventListener('click', () => {
  const start = extractedTextArea.selectionStart;
  const end = extractedTextArea.selectionEnd;
  const selectedText = extractedTextArea.value.substring(start, end);

  if (!selectedText.trim()) {
    alert('Select / highlight some words or a paragraph from the text box below first!');
    return;
  }
  speakText(selectedText);
});

// Pause / Resume
pauseBtn.addEventListener('click', () => {
  toggleSpeechPlayback();
});

// Stop Dictation
stopBtn.addEventListener('click', () => {
  speechToken += 1;
  synth.cancel();
  isSpeaking = false;
  playbackState = 'idle';
  currentSpeechText = '';
  currentSpeechIndex = 0;
  speechStartIndex = 0;
  speechStartedAt = 0;
  playBtn.textContent = '▶ Play All';
});

// Spacebar Shortcut for Pause / Resume
document.addEventListener('keydown', (e) => {
  const target = e.target;
  const isSpaceControl = target.matches(
    'textarea, input, select, button, [contenteditable="true"]'
  );
  const isArrowControl = target.matches(
    'textarea, input:not([type="range"]), select, [contenteditable="true"]'
  );

  if (!isArrowControl && e.code === 'ArrowDown') {
    e.preventDefault();
    changeSpeed(Number(speedRate.value) - 0.05);
    return;
  }

  if (!isArrowControl && e.code === 'ArrowUp') {
    e.preventDefault();
    changeSpeed(Number(speedRate.value) + 0.05);
    return;
  }

  if (e.code !== 'Space' || e.repeat || isSpaceControl) {
    return;
  }

  e.preventDefault();
  toggleSpeechPlayback(true);
});

// Selection Status updates
extractedTextArea.addEventListener('select', () => {
  const start = extractedTextArea.selectionStart;
  const end = extractedTextArea.selectionEnd;
  const len = end - start;
  if (len > 0) {
    selectionStatus.textContent = `${len} characters selected. Click "Read Selected Only" to dictate.`;
    selectionStatus.style.color = '#38bdf8';
  } else {
    selectionStatus.textContent = 'Highlight text to dictate specific section';
    selectionStatus.style.color = '#94a3b8';
  }
});
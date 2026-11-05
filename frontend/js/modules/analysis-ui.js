/**
 * Omnizart Studio — AI Music Theory & Analysis UI Module
 * Interacts with /api/analyze to provide harmonic breakdown, key/scale detection,
 * multi-track synergy analysis, and interactive follow-up Q&A.
 */

import { getApiBaseUrl } from '../api-client.js';
import { getLanguage, t } from '../i18n.js';

export function formatMarkdown(text) {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/^### (.*$)/gim, '<h4>$1</h4>')
    .replace(/^## (.*$)/gim, '<h4>$1</h4>')
    .replace(/^# (.*$)/gim, '<h4>$1</h4>')
    .replace(/\n\n/g, '<p></p>')
    .replace(/\n/g, '<br>');
}

export class AnalysisUI {
  constructor(options = {}) {
    this.apiEndpoint = options.apiEndpoint || `${getApiBaseUrl()}/api/analyze`;
    this.fetchFn = options.fetchFn || fetch.bind(window);

    this.isOpen = false;
    this.isAnalyzing = false;
    this.hasAnalyzed = false;
    this.currentNotes = [];
    this.currentDuration = 0;
    this.currentTitle = '';
    this.chatHistory = [];

    this.initElements();
    this.bindEvents();
  }

  initElements() {
    this.btnTrigger = document.getElementById('btnAiAnalyze');
    this.drawer = document.getElementById('aiDrawer');
    this.backdrop = document.getElementById('aiDrawerBackdrop');
    this.btnClose = document.getElementById('btnCloseAiDrawer');
    this.drawerBody = document.getElementById('aiDrawerBody');
    this.loadingBox = document.getElementById('aiLoadingBox');
    this.chipsWrap = document.getElementById('aiChipsWrap');
    this.inputQuestion = document.getElementById('aiInputQuestion');
    this.btnSend = document.getElementById('btnAiSend');
  }

  bindEvents() {
    if (this.btnTrigger) {
      this.btnTrigger.addEventListener('click', () => this.toggleDrawer());
    }
    if (this.btnClose) {
      this.btnClose.addEventListener('click', () => this.closeDrawer());
    }
    if (this.backdrop) {
      this.backdrop.addEventListener('click', () => this.closeDrawer());
    }
    if (this.btnSend) {
      this.btnSend.addEventListener('click', () => this.handleSubmitQuestion());
    }
    if (this.inputQuestion) {
      this.inputQuestion.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.handleSubmitQuestion();
        }
      });
    }

    if (this.chipsWrap) {
      this.chipsWrap.addEventListener('click', (e) => {
        const chip = e.target.closest('.ai-chip');
        if (chip && chip.dataset.prompt) {
          e.preventDefault();
          this.handleSubmitQuestion(chip.dataset.prompt);
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.isOpen) {
          this.closeDrawer();
        }
      });
    }
  }

  enableSession(parsedMidi, title) {
    this.currentNotes = parsedMidi?.notes || [];
    this.currentDuration = parsedMidi?.duration || 0;
    this.currentTitle = title || '';
    this.hasAnalyzed = false;
    this.chatHistory = [];

    if (this.btnTrigger) {
      this.btnTrigger.disabled = !this.currentNotes.length;
    }

    this.resetDrawerBody();
  }

  disableSession() {
    this.currentNotes = [];
    this.currentDuration = 0;
    this.hasAnalyzed = false;
    this.chatHistory = [];

    if (this.btnTrigger) {
      this.btnTrigger.disabled = true;
    }
    this.closeDrawer();
    this.resetDrawerBody();
  }

  toggleDrawer() {
    if (this.isOpen) {
      this.closeDrawer();
    } else {
      this.openDrawer();
    }
  }

  openDrawer() {
    this.isOpen = true;
    if (this.drawer) this.drawer.classList.add('open');
    if (this.backdrop) this.backdrop.classList.add('open');

    if (!this.hasAnalyzed && this.currentNotes.length > 0 && !this.isAnalyzing) {
      this.runInitialAnalysis();
    }
  }

  closeDrawer() {
    this.isOpen = false;
    if (this.drawer) this.drawer.classList.remove('open');
    if (this.backdrop) this.backdrop.classList.remove('open');
  }

  resetDrawerBody() {
    if (!this.drawerBody) return;
    this.drawerBody.innerHTML = `
      <div class="ai-empty-prompt" id="aiEmptyPrompt">
        <div class="ai-empty-icon">✨</div>
        <div class="ai-empty-text" data-i18n="aiDrawerSubtitle">
          ${t('aiDrawerSubtitle')}
        </div>
      </div>
    `;
  }

  setLoading(active) {
    this.isAnalyzing = active;
    if (this.loadingBox) {
      this.loadingBox.classList.toggle('active', active);
    }
    if (this.btnSend) {
      this.btnSend.disabled = active;
    }
    if (this.inputQuestion) {
      this.inputQuestion.disabled = active;
    }
  }

  async runInitialAnalysis() {
    this.setLoading(true);
    const emptyPrompt = document.getElementById('aiEmptyPrompt');
    if (emptyPrompt) emptyPrompt.style.display = 'none';

    try {
      const res = await this.fetchFn(this.apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes: this.currentNotes,
          duration: this.currentDuration,
          title: this.currentTitle,
          language: getLanguage(),
        }),
      });

      const data = await res.json();
      if (data.success && data.text) {
        this.hasAnalyzed = true;
        this.chatHistory.push({ role: 'assistant', content: data.text });
        this.appendCard(data.text);
      } else {
        this.appendError(data.error || t('aiErrFailed'));
      }
    } catch (err) {
      this.appendError(t('aiErrFailed'));
    } finally {
      this.setLoading(false);
    }
  }

  async handleSubmitQuestion(overrideText) {
    const text = overrideText || this.inputQuestion?.value?.trim();
    if (!text || this.isAnalyzing) return;

    if (this.inputQuestion) this.inputQuestion.value = '';

    // Append user message bubble
    this.appendBubble(text, 'user');
    this.chatHistory.push({ role: 'user', content: text });

    this.setLoading(true);

    try {
      const res = await this.fetchFn(this.apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes: this.currentNotes,
          duration: this.currentDuration,
          title: this.currentTitle,
          question: text,
          history: this.chatHistory.slice(0, -1), // prior turns
          language: getLanguage(),
        }),
      });

      const data = await res.json();
      if (data.success && data.text) {
        this.chatHistory.push({ role: 'assistant', content: data.text });
        this.appendBubble(data.text, 'assistant');
      } else {
        this.appendError(data.error || t('aiErrFailed'));
      }
    } catch {
      this.appendError(t('aiErrFailed'));
    } finally {
      this.setLoading(false);
    }
  }

  appendCard(text) {
    if (!this.drawerBody) return;
    const card = document.createElement('div');
    card.className = 'ai-card';
    card.innerHTML = formatMarkdown(text);
    this.drawerBody.appendChild(card);
    this.scrollToBottom();
  }

  appendBubble(text, role) {
    if (!this.drawerBody) return;
    const bubble = document.createElement('div');
    bubble.className = `ai-bubble ${role}`;
    bubble.innerHTML = formatMarkdown(text);
    this.drawerBody.appendChild(bubble);
    this.scrollToBottom();
  }

  appendError(message) {
    if (!this.drawerBody) return;
    const errBox = document.createElement('div');
    errBox.className = 'ai-bubble assistant';
    errBox.style.borderColor = 'rgba(239, 68, 68, 0.4)';
    errBox.style.color = '#fca5a5';
    errBox.textContent = message;
    this.drawerBody.appendChild(errBox);
    this.scrollToBottom();
  }

  scrollToBottom() {
    if (this.drawerBody) {
      this.drawerBody.scrollTop = this.drawerBody.scrollHeight;
    }
  }
}


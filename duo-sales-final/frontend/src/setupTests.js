// Jest setup for the notes feature tests (includes JSDOM layout shims for TipTap/ProseMirror).
import '@testing-library/jest-dom';

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = window.ResizeObserver || ResizeObserverMock;

if (!window.matchMedia) {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; },
  });
}

// ProseMirror layout / event shims for jest-environment-jsdom
const emptyRect = () => ({
  x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0,
  toJSON() { return this; },
});

class FakeDOMRectList extends Array {
  item(index) { return this[index] || null; }
}

if (typeof document.elementFromPoint !== 'function') {
  document.elementFromPoint = () => null;
}

if (typeof Range !== 'undefined') {
  if (typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = emptyRect;
  }
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = () => new FakeDOMRectList();
  }
}

if (typeof HTMLElement !== 'undefined') {
  if (typeof HTMLElement.prototype.getClientRects !== 'function') {
    HTMLElement.prototype.getClientRects = () => new FakeDOMRectList();
  }
  if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
}

if (typeof global.ClipboardEvent === 'undefined') {
  global.ClipboardEvent = class ClipboardEvent extends Event {
    constructor(type, eventInitDict = {}) {
      super(type, eventInitDict);
      this.clipboardData = eventInitDict.clipboardData || null;
    }
  };
  window.ClipboardEvent = global.ClipboardEvent;
}

if (typeof global.DragEvent === 'undefined') {
  global.DragEvent = class DragEvent extends Event {
    constructor(type, eventInitDict = {}) {
      super(type, eventInitDict);
      this.dataTransfer = eventInitDict.dataTransfer || null;
    }
  };
  window.DragEvent = global.DragEvent;
}

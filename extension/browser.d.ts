// Chromium APIs used by the extension, including the document-scoped messaging option.
declare const chrome: {
  runtime: {
    id: string
    getURL(path: string): string
    sendMessage<T = unknown>(message: unknown): Promise<T>
    onMessage: {
      addListener(listener: (
        message: unknown,
        sender: { id?: string; url?: string; tab?: { id?: number } },
        respond: (response: unknown) => void,
      ) => boolean | void): void
    }
  }
  scripting: {
    executeScript(injection: { target: { tabId: number }; files: string[] }):
      Promise<{ frameId: number; documentId?: string }[]>
  }
  tabs: {
    get(tabId: number): Promise<{ id?: number; url?: string }>
    query(query: { active: boolean; lastFocusedWindow: boolean }): Promise<{ id?: number; url?: string }[]>
    sendMessage<T = unknown>(tabId: number, message: unknown, options: { documentId: string }): Promise<T>
    onRemoved: { addListener(listener: (tabId: number) => void): void }
    onUpdated: { addListener(listener: (tabId: number, info: { status?: string; url?: string }) => void): void }
  }
}

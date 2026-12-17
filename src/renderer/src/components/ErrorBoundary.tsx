import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  fallbackTitle?: string
  onReset?: () => void
}

interface State {
  hasError: boolean
  message: string
}

/** 防止單一元件或彈窗渲染錯誤導致整個 React 畫面樹卸載變空白 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || '未知渲染錯誤' }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children
    return (
      <div className="modal-backdrop" onClick={() => {
        this.setState({ hasError: false, message: '' })
        this.props.onReset?.()
      }}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-heading">
            <strong>{this.props.fallbackTitle ?? '畫面發生錯誤'}</strong>
          </div>
          <p className="danger-text">{this.state.message}</p>
          <div className="modal-actions">
            <button
              className="btn primary"
              onClick={() => {
                this.setState({ hasError: false, message: '' })
                this.props.onReset?.()
              }}
            >
              關閉
            </button>
          </div>
        </div>
      </div>
    )
  }
}

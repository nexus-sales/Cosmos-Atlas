'use client';

import { Component, type ReactNode, type ErrorInfo } from 'react';
import { useAppStore } from '@/stores/useAppStore';

interface Props {
    children: ReactNode;
    /** Mensaje a mostrar en el fallback (opcional) */
    label?: string;
    /** UI de recuperación opcional cuando el ErrorBoundary envuelve un Canvas completo */
    fallback?: ReactNode;
}

interface State {
    hasError: boolean;
    message: string;
}

/**
 * Error Boundary genérico para componentes 3D/WebGL.
 * React necesita una class component para capturar errores en el árbol.
 */
export default class ErrorBoundary extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = { hasError: false, message: '' };
    }

    static getDerivedStateFromError(error: Error): State {
        return { hasError: true, message: error.message };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        const label = this.props.label ?? 'componente';
        useAppStore.getState().reportRenderError(label, error.message);
        if (process.env.NODE_ENV === 'development') {
            console.error(`[ErrorBoundary] Crash en ${label}:`, error.name, error.message, info.componentStack);
        } else {
            console.error(`[ErrorBoundary] Crash en ${label}:`, error.name, error.message);
        }
    }

    render() {
        if (this.state.hasError) {
            return this.props.fallback ?? null;
        }
        return this.props.children;
    }
}

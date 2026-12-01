import { Injectable, signal } from '@angular/core';

export type TipoNotificacion = 'error' | 'success' | 'delete';

@Injectable({ providedIn: 'root' })
export class NotificationService {
  mensaje = signal<string>('');
  tipo = signal<TipoNotificacion>('success');
  visible = signal<boolean>(false);

  private timeoutId: ReturnType<typeof setTimeout> | null = null;
  private cursorEncima = false;
  private duracionMs = 3500;

  mostrar(mensaje: string, tipo: TipoNotificacion = 'success', duracionMs = 3500): void {
    this.limpiarTimer();
    this.duracionMs = duracionMs;
    this.mensaje.set(mensaje);
    this.tipo.set(tipo);
    this.visible.set(true);

    if (!this.cursorEncima && this.duracionMs > 0) {
      this.iniciarTimer();
    }
  }

  onMouseEnter(): void {
    this.cursorEncima = true;
    this.limpiarTimer();
  }

  onMouseLeave(): void {
    this.cursorEncima = false;
    if (this.visible() && this.duracionMs > 0) {
      this.iniciarTimer();
    }
  }

  cerrar(): void {
    this.limpiarTimer();
    this.cursorEncima = false;
    this.visible.set(false);
  }

  private iniciarTimer(): void {
    this.limpiarTimer();
    this.timeoutId = setTimeout(() => {
      if (!this.cursorEncima) {
        this.visible.set(false);
      }
    }, this.duracionMs);
  }

  private limpiarTimer(): void {
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
  }
}
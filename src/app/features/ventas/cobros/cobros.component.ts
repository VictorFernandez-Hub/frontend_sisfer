import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';
import { NotificationService } from '../../../core/services/notification.service';
import { AuthService } from '../../../core/services/auth.service';
import { CobroService, ConfigCobro, CuentaBanco, MetodoCobro } from '../servicios/cobro.service';

@Component({
  selector: 'app-cobros',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './cobros.component.html',
  styleUrl: './cobros.component.css'
})
export class CobrosComponent implements OnInit {
  private readonly cobroService = inject(CobroService);
  private readonly notificacion = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);
  readonly puedeEditar = this.auth.tieneRol(['ADMIN_NEGOCIO', 'ROLE_ADMIN_NEGOCIO', 'MOD_COBROS_EDIT']);

  celular = '';
  metodos = signal<MetodoCobro[]>([]);
  cuentas = signal<CuentaBanco[]>([]);

  ngOnInit(): void {
    this.cargar();
  }

  cargar(): void {
    this.cobroService
      .configuracion()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (datos: ConfigCobro) => {
          this.celular = datos.celular ?? '';
          this.metodos.set(datos.metodos ?? []);
          this.cuentas.set(datos.cuentas ?? []);
        },
        error: (err: HttpErrorResponse) =>
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudieron leer los datos de cobro.'), 'error')
      });
  }

  guardarCelular(): void {
    this.cobroService
      .guardarCelular(this.celular.trim())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () =>
          this.notificacion.mostrar('El número de teléfono de la billetera digital fue actualizado.', 'success'),
        error: (err: HttpErrorResponse) =>
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo guardar el celular.'), 'error')
      });
  }

  guardarCuenta(cuenta: CuentaBanco): void {
    this.cobroService
      .guardarCuenta(cuenta)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () =>
          this.notificacion.mostrar(`La cuenta del banco ${this.nombreBanco(cuenta.banco)} fue actualizada.`, 'success'),
        error: (err: HttpErrorResponse) =>
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo guardar la cuenta.'), 'error')
      });
  }

  cambiarMetodo(metodo: MetodoCobro): void {
    if (metodo.codigo === 'EFECTIVO') return;
    const estado = metodo.estado === 'ACTIVO' ? 'INACTIVO' : 'ACTIVO';
    this.cobroService
      .cambiarMetodo(metodo.id, estado)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          metodo.estado = estado;
          this.notificacion.mostrar(`${metodo.nombre} está ${estado === 'ACTIVO' ? 'activo' : 'inactivo'}.`, 'success');
        },
        error: (err: HttpErrorResponse) =>
          this.notificacion.mostrar(extraerMensajeError(err, 'No se pudo cambiar el medio de pago.'), 'error')
      });
  }

  claseBanco(banco: string): string {
    return banco.toLowerCase();
  }

  nombreBanco(banco: string): string {
    if (banco === 'INTERBANK') return 'Interbank';
    if (banco === 'SCOTIABANK') return 'Scotiabank';
    return banco;
  }
}
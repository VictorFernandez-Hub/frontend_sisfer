import { Component, OnInit, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RolService } from '../../usuarios/servicios/rol.service';
import { BuscadorComponent } from '../../../shared/components/buscador/buscador.component';
import { NotificationService, TipoNotificacion } from '../../../core/services/notification.service';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';

@Component({
  selector: 'app-rol-lista',
  standalone: true,
  imports: [CommonModule, FormsModule, BuscadorComponent],
  templateUrl: './rol-lista.component.html',
  styleUrls: ['./rol-lista.component.css']
})
export class RolListaComponent implements OnInit {
  private rolService = inject(RolService);
  private destroyRef = inject(DestroyRef);
  notificationService = inject(NotificationService);

  roles = signal<any[]>([]);
  private rolesOriginales: any[] = [];
  private ultimoFiltro = '';
  cargando = signal<boolean>(false);
  guardando = signal<boolean>(false);

  codigo = '';
  nombre = '';
  descripcion = '';

  // Módulos que se pueden asignar a un rol (mismos que RolController.MODULOS_ASIGNABLES del backend).
  readonly MODULOS = [
    { codigo: 'CLIENTES', nombre: 'Clientes' },
    { codigo: 'PRODUCTOS', nombre: 'Productos' },
    { codigo: 'PROVEEDORES', nombre: 'Proveedores' },
    { codigo: 'VENTAS', nombre: 'Ventas' },
    { codigo: 'COBROS', nombre: 'Cobros' },
    { codigo: 'COMPRAS', nombre: 'Compras' },
    { codigo: 'INVENTARIO', nombre: 'Inventario' },
    { codigo: 'KARDEX', nombre: 'Kardex' },
    { codigo: 'USUARIOS', nombre: 'Usuarios' },
    { codigo: 'ROLES', nombre: 'Roles' },
    { codigo: 'BITACORA', nombre: 'Bitácora' }
  ];

  modulos: Record<string, boolean> = this.modulosVacios();
  mostrarForm = signal(false);
  editando = signal<any>(null);

  ngOnInit(): void {
    this.cargar();
  }

  private notificar(mensaje: string, tipo: TipoNotificacion = 'success', duracionMs = 3500): void {
    this.notificationService.mostrar(mensaje, tipo, duracionMs);
  }

  todosMarcados(): boolean {
    return this.MODULOS.every(m => this.modulos[m.codigo]);
  }

  marcarTodos(marcar: boolean): void {
    this.modulos = Object.fromEntries(this.MODULOS.map(m => [m.codigo, marcar]));
  }

  cargar(): void {
    this.cargando.set(true);
    this.rolService
      .listar()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.rolesOriginales = data;
          this.filtrarRoles(this.ultimoFiltro);
          this.cargando.set(false);
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al cargar roles:', err);
          this.notificar(extraerMensajeError(err, 'No se pudieron cargar los roles.'), 'error');
          this.cargando.set(false);
        }
      });
  }

  cargarParaEditar(r: any): void {
    this.editando.set(r);
    this.codigo = r.codigo;
    this.nombre = r.nombre;
    this.descripcion = r.descripcion;
    this.modulos = Object.fromEntries(
      this.MODULOS.map(m => [m.codigo, (r.modulos || []).includes(m.codigo)])
    );
    this.mostrarForm.set(true);
  }

  eliminarRol(r: any): void {
    if (!r?.idRol) return;
    if (!confirm('¿Eliminar el rol ' + r.codigo + '?')) return;

    this.rolService
      .eliminar(r.idRol)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.rolesOriginales = this.rolesOriginales.filter(item => item.idRol !== r.idRol);
          this.filtrarRoles(this.ultimoFiltro);
          this.notificar('Rol eliminado exitosamente.', 'delete');
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al eliminar rol:', err);
          this.notificar(extraerMensajeError(err, 'No se pudo eliminar el rol.'), 'error');
        }
      });
  }

  guardar(): void {
    if (this.guardando()) return;

    const codigoLimpio = this.codigo.trim().toUpperCase();
    const nombreLimpio = this.nombre.trim();

    if (!codigoLimpio || !nombreLimpio) {
      this.notificar('Ingrese código y nombre.', 'error');
      return;
    }

    const elegidos = Object.entries(this.modulos)
      .filter(([, v]) => v)
      .map(([k]) => k);

    const datos = {
      codigo: codigoLimpio,
      nombre: nombreLimpio,
      descripcion: this.descripcion.trim(),
      modulos: elegidos
    };

    const rolActual = this.editando();
    const peticion = rolActual
      ? this.rolService.actualizar(rolActual.idRol, datos)
      : this.rolService.crear(datos);

    this.guardando.set(true);

    peticion
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.guardando.set(false);
          this.editando.set(null);
          this.limpiar();
          this.mostrarForm.set(false);
          this.cargar();
          this.notificar(rolActual ? 'Rol actualizado.' : 'Rol creado.', 'success');
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al guardar rol:', err);
          this.guardando.set(false);
          this.notificar(extraerMensajeError(err, 'No se pudo guardar el rol.'), 'error');
        }
      });
  }

  nuevo(): void {
    this.editando.set(null);
    this.limpiar();
    this.mostrarForm.set(true);
  }

  cerrar(): void {
    this.mostrarForm.set(false);
    this.editando.set(null);
  }

  limpiar(): void {
    this.codigo = '';
    this.nombre = '';
    this.descripcion = '';
    this.modulos = this.modulosVacios();
  }

  private modulosVacios(): Record<string, boolean> {
    return Object.fromEntries(this.MODULOS.map(m => [m.codigo, false]));
  }

  filtrarRoles(termino: string): void {
    this.ultimoFiltro = termino.trim().toLowerCase();

    if (!this.ultimoFiltro) {
      this.roles.set(this.rolesOriginales);
      return;
    }

    const resultados = this.rolesOriginales.filter(rol => {
      const codigo = rol.codigo?.toLowerCase() || '';
      const nombre = rol.nombre?.toLowerCase() || '';
      const descripcion = rol.descripcion?.toLowerCase() || '';

      return (
        codigo.includes(this.ultimoFiltro) ||
        nombre.includes(this.ultimoFiltro) ||
        descripcion.includes(this.ultimoFiltro)
      );
    });

    this.roles.set(resultados);
  }
}
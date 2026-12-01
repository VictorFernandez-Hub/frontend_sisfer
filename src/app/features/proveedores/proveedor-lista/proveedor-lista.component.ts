import { Component, OnInit, DestroyRef, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BuscadorComponent } from '../../../shared/components/buscador/buscador.component';
import { VentanaErrorComponent } from '../../../shared/components/ventana-error/ventana-error.component';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';
import { enmascararNombre } from '../../../shared/utils/privacidad.util';
import { ConsultaIdentidadService } from '../../../core/services/consulta-identidad.service';
import { AuthService } from '../../../core/services/auth.service';
import { NotificationService, TipoNotificacion } from '../../../core/services/notification.service';
import { Proveedor, TipoDocProveedor } from '../modelos/proveedor.model';
import { ProveedorService } from '../servicios/proveedor.service';

// Patrones por tipo de documento (mismas reglas que ProveedorServiceImpl)
const PATRONES_DOC: Record<TipoDocProveedor, { patron: RegExp; maxLength: number; ayuda: string }> = {
  RUC: { patron: /^(10|15|17|20)[0-9]{9}$/, maxLength: 11, ayuda: '11 dígitos, empieza con 10, 15, 17 o 20' },
  DNI: { patron: /^[0-9]{8}$/, maxLength: 8, ayuda: '8 dígitos' },
  CE:  { patron: /^[A-Za-z0-9]{6,12}$/, maxLength: 12, ayuda: '6 a 12 caracteres' },
  PAS: { patron: /^[A-Za-z0-9]{6,12}$/, maxLength: 12, ayuda: '6 a 12 caracteres' }
};

@Component({
  selector: 'app-proveedor-lista',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, BuscadorComponent, VentanaErrorComponent],
  templateUrl: './proveedor-lista.component.html',
  styleUrl: './proveedor-lista.component.css'
})
export class ProveedorListaComponent implements OnInit {
  private fb = inject(FormBuilder);
  private proveedorService = inject(ProveedorService);
  private consulta = inject(ConsultaIdentidadService);
  private authService = inject(AuthService);
  private destroyRef = inject(DestroyRef);
  notificationService = inject(NotificationService);

  avisoDocumento = signal('');
  errorDocumento = signal('');
  private ultimaConsulta = '';
  private documentoIncorrecto = false;

  proveedores = signal<Proveedor[]>([]);
  proveedorParaEditar = signal<Proveedor | null>(null);
  cargando = signal<boolean>(false);
  guardando = signal<boolean>(false);
  termino = signal<string>('');

  // Mismos roles que SecurityConfig para /api/proveedores/**
  readonly puedeGestionar = computed(() => this.authService.tieneRol([
    'ADMIN_SISTEMA', 'ROLE_ADMIN_SISTEMA', 'ADMIN_NEGOCIO', 'ROLE_ADMIN_NEGOCIO', 'ALMACENERO', 'ROLE_ALMACENERO', 'MOD_PROVEEDORES'
  ]));

  // Filtro en memoria: documento, razón social, nombre comercial o contacto
  proveedoresFiltrados = computed(() => {
    const t = this.termino().trim().toLowerCase();
    if (!t) return this.proveedores();
    return this.proveedores().filter(p =>
      p.num_doc.toLowerCase().includes(t) ||
      p.razon_social.toLowerCase().includes(t) ||
      (p.nom_comercial ?? '').toLowerCase().includes(t) ||
      (p.contacto ?? '').toLowerCase().includes(t)
    );
  });

  readonly tiposDoc: TipoDocProveedor[] = ['RUC'];
  proveedorForm!: FormGroup;

  ngOnInit(): void {
    this.initForm();
    this.escucharCambioTipoDoc();
    this.cargarProveedores();
  }

  private notificar(mensaje: string, tipo: TipoNotificacion = 'success', duracionMs = 3500): void {
    this.notificationService.mostrar(mensaje, tipo, duracionMs);
  }

  private initForm(): void {
    this.proveedorForm = this.fb.group({
      id_proveedor: [{ value: null, disabled: true }],
      tipo_doc: ['RUC', [Validators.required]],
      num_doc: ['', [Validators.required, Validators.pattern(PATRONES_DOC.RUC.patron)]],
      razon_social: ['', [Validators.required, Validators.maxLength(150)]],
      nom_comercial: ['', [Validators.maxLength(150)]],
      telefono: ['', [Validators.required, Validators.pattern(/^9[0-9]{8}$/)]],
      telefono_fijo: ['', [Validators.pattern(/^[0-9]{6,7}$/)]],
      anexo: ['', [Validators.pattern(/^[0-9]{1,6}$/)]],
      email: ['', [Validators.email, Validators.maxLength(120)]],
      direccion: ['', [Validators.maxLength(200)]],
      contacto: ['', [Validators.maxLength(100)]],
      estado: ['ACTIVO', [Validators.required]]
    });
  }

  /** Cambia la validación del N° de documento según el tipo elegido */
  private escucharCambioTipoDoc(): void {
    this.proveedorForm
      .get('tipo_doc')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((tipo: TipoDocProveedor) => {
        const control = this.proveedorForm.get('num_doc');
        const regla = PATRONES_DOC[tipo] ?? PATRONES_DOC.RUC;
        control?.setValidators([Validators.required, Validators.pattern(regla.patron)]);
        control?.updateValueAndValidity();
        this.ultimaConsulta = '';
        this.avisoDocumento.set('');
      });
  }

  buscarDocumento(): void {
    const tipo = this.proveedorForm.get('tipo_doc')?.value;
    const numero = String(this.proveedorForm.get('num_doc')?.value ?? '').replace(/\D/g, '');
    if (tipo !== 'RUC' && tipo !== 'DNI') return;
    const largo = tipo === 'RUC' ? 11 : 8;
    if (numero.length !== largo || numero === this.ultimaConsulta) return;

    this.ultimaConsulta = numero;
    this.avisoDocumento.set('Buscando datos...');

    const alFallar = (err: HttpErrorResponse) => {
      this.avisoDocumento.set('');
      this.documentoIncorrecto = true;
      this.proveedorForm.patchValue({ razon_social: '' });
      const msg = extraerMensajeError(err, `El ${tipo} es incorrecto.`);
      this.errorDocumento.set(msg);
      this.notificar(msg, 'error');
    };

    if (tipo === 'RUC') {
      this.consulta
        .ruc(numero)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: datos => {
            if (!datos.razonSocial) {
              this.avisoDocumento.set('No se encontró. Escriba el nombre.');
              return;
            }
            this.proveedorForm.patchValue({
              razon_social: datos.razonSocial,
              direccion: datos.direccion || this.proveedorForm.get('direccion')?.value
            });
            this.documentoIncorrecto = false;
            this.errorDocumento.set('');
            this.avisoDocumento.set('Datos encontrados. Revise el nombre antes de guardar.');
          },
          error: alFallar
        });
    } else {
      this.consulta
        .dni(numero)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: datos => {
            if (!datos.nombreCompleto) {
              this.avisoDocumento.set('No se encontró. Escriba el nombre.');
              return;
            }
            this.proveedorForm.patchValue({ razon_social: datos.nombreCompleto });
            this.documentoIncorrecto = false;
            this.errorDocumento.set('');
            this.avisoDocumento.set('Datos encontrados. Revise el nombre antes de guardar.');
          },
          error: alFallar
        });
    }
  }

  nombreVisible(proveedor: Proveedor): string {
    return proveedor.tipo_doc === 'DNI' ? enmascararNombre(proveedor.razon_social) : proveedor.razon_social;
  }

  /** Datos de ayuda para el input del documento (maxlength y texto del label) */
  reglaDocActual() {
    const tipo = this.proveedorForm.get('tipo_doc')?.value as TipoDocProveedor;
    return PATRONES_DOC[tipo] ?? PATRONES_DOC.RUC;
  }

  esInvalido(campo: string): boolean {
    const control = this.proveedorForm.get(campo);
    if (!control) return false;
    const tieneValor = control.value !== null && control.value !== '';
    return control.invalid && (control.touched || tieneValor);
  }

  filtrarProveedores(termino: string): void {
    this.termino.set(termino);
  }

  cargarProveedores(): void {
    this.cargando.set(true);

    this.proveedorService
      .obtenerProveedores()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.proveedores.set(data);
          this.cargando.set(false);
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al obtener los proveedores:', err);
          this.notificar(extraerMensajeError(err, 'No se pudieron cargar los proveedores.'), 'error');
          this.cargando.set(false);
        }
      });
  }

  prepararNuevoProveedor(): void {
    this.proveedorParaEditar.set(null);
    this.documentoIncorrecto = false;
    this.ultimaConsulta = '';
    this.avisoDocumento.set('');
    this.errorDocumento.set('');
    this.resetearFormulario();
  }

  editar(proveedor: Proveedor): void {
    this.documentoIncorrecto = false;
    this.errorDocumento.set('');
    this.proveedorParaEditar.set(proveedor);
    this.proveedorForm.patchValue({
      id_proveedor: proveedor.id_proveedor,
      tipo_doc: proveedor.tipo_doc,
      num_doc: proveedor.num_doc,
      razon_social: proveedor.razon_social,
      nom_comercial: proveedor.nom_comercial || '',
      telefono: proveedor.telefono || '',
      telefono_fijo: proveedor.telefono_fijo || '',
      anexo: proveedor.anexo || '',
      email: proveedor.email || '',
      direccion: proveedor.direccion || '',
      contacto: proveedor.contacto || '',
      estado: proveedor.estado
    });
  }

  guardarProveedor(): void {
    if (this.guardando()) return;

    if (this.documentoIncorrecto) {
      const tipo = this.proveedorForm.get('tipo_doc')?.value === 'DNI' ? 'DNI' : 'RUC';
      const msg = `El ${tipo} es incorrecto.`;
      this.errorDocumento.set(msg);
      this.notificar(msg, 'error');
      return;
    }
    if (this.proveedorForm.invalid) {
      this.proveedorForm.markAllAsTouched();
      this.notificar('Complete y corrija los campos obligatorios del formulario.', 'error');
      return;
    }

    this.guardando.set(true);
    const valores = this.proveedorForm.getRawValue();
    const proveedor: Proveedor = {
      ...valores,
      num_doc: String(valores.num_doc).trim().toUpperCase()
    };

    const editando = this.proveedorParaEditar();
    const peticion = editando
      ? this.proveedorService.actualizarProveedor(editando.id_proveedor!, proveedor)
      : this.proveedorService.crearProveedor(proveedor);

    peticion
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.guardando.set(false);
          this.cerrarModal();
          this.cargarProveedores();
          this.notificar(
            editando ? 'Proveedor actualizado exitosamente.' : 'Proveedor registrado exitosamente.',
            'success'
          );
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al guardar el proveedor:', err);
          this.guardando.set(false);
          this.notificar(extraerMensajeError(err, 'No se pudo guardar el proveedor.'), 'error');
        }
      });
  }

  cambiarEstado(proveedor: Proveedor): void {
    if (!proveedor.id_proveedor) return;
    const nuevoEstado = proveedor.estado === 'ACTIVO' ? 'INACTIVO' : 'ACTIVO';

    this.proveedorService
      .actualizarProveedor(proveedor.id_proveedor, { ...proveedor, estado: nuevoEstado })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.cargarProveedores();
          this.notificar(`Estado actualizado a ${nuevoEstado}.`, 'success');
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al cambiar el estado:', err);
          this.notificar(extraerMensajeError(err, 'No se pudo cambiar el estado del proveedor.'), 'error');
        }
      });
  }

  eliminar(proveedor: Proveedor): void {
    if (!proveedor.id_proveedor) return;
    if (!confirm(`¿Eliminar al proveedor "${proveedor.razon_social}"?`)) return;

    this.proveedorService
      .eliminarProveedor(proveedor.id_proveedor)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.cargarProveedores();
          this.notificar('Proveedor eliminado exitosamente.', 'delete');
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al eliminar el proveedor:', err);
          this.notificar(extraerMensajeError(err, 'No se pudo eliminar el proveedor.'), 'error');
        }
      });
  }

  resetearFormulario(): void {
    this.errorDocumento.set('');
    this.proveedorForm.reset({
      id_proveedor: this.proveedorParaEditar()?.id_proveedor ?? null,
      tipo_doc: 'RUC',
      num_doc: '',
      razon_social: '',
      nom_comercial: '',
      telefono: '',
      telefono_fijo: '',
      anexo: '',
      email: '',
      direccion: '',
      contacto: '',
      estado: 'ACTIVO'
    });
  }

  soloNumerosDoc(event: Event): void {
    const input = event.target as HTMLInputElement;
    const limpio = input.value.replace(/[^0-9]/g, '').slice(0, 11);
    this.proveedorForm.get('num_doc')?.setValue(limpio, { emitEvent: false });
  }

  private cerrarModal(): void {
    const modalElement = document.getElementById('modalRegistroProv');
    if (modalElement) {
      const modalInstance = (window as any).bootstrap?.Modal?.getInstance(modalElement);
      modalInstance?.hide();
    }
  }
}
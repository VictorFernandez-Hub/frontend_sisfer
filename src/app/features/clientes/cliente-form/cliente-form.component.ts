import { Component, DestroyRef, EventEmitter, Input, OnChanges, OnInit, Output, SimpleChanges, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Cliente } from '../modelos/cliente.model';
import { ConsultaIdentidadService } from '../../../core/services/consulta-identidad.service';
import { VentanaErrorComponent } from '../../../shared/components/ventana-error/ventana-error.component';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';

@Component({
  selector: 'app-cliente-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, VentanaErrorComponent],
  templateUrl: './cliente-form.component.html',
  styleUrl: './cliente-form.component.css'
})
export class ClienteFormComponent implements OnInit, OnChanges {
  private fb = inject(FormBuilder);
  private consulta = inject(ConsultaIdentidadService);
  private destroyRef = inject(DestroyRef);

  @Input() clienteParaEditar: Cliente | null = null;
  @Output() alGuardar = new EventEmitter<Cliente>();

  clienteForm!: FormGroup;
  avisoDocumento = signal('');
  errorDocumento = signal('');
  private ultimaConsulta = '';
  private documentoIncorrecto = false;

  get f() {
    return this.clienteForm.controls;
  }

  ngOnInit(): void {
    this.initForm();
    this.escucharCambioTipoDoc();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['clienteParaEditar'] && this.clienteForm) {
      if (this.clienteParaEditar) {
        this.clienteForm.patchValue(this.clienteParaEditar);
        this.ultimaConsulta = this.clienteParaEditar.num_doc || '';
        this.documentoIncorrecto = false;
        this.avisoDocumento.set('');
        this.errorDocumento.set('');
      } else {
        this.resetearFormulario();
      }
    }
  }

  private initForm(): void {
    this.clienteForm = this.fb.group({
      id_cliente: [{ value: null, disabled: true }],
      tipo_doc: ['DNI', [Validators.required]],
      num_doc: ['', [Validators.required, Validators.pattern(/^[0-9]{8}$/)]],
      nombres: ['', [Validators.required, Validators.maxLength(150)]],
      telefono: ['', [Validators.required, Validators.pattern(/^9[0-9]{8}$/)]],
      direccion: ['', [Validators.required, Validators.maxLength(200)]],
      email: ['', [Validators.required, Validators.email, Validators.maxLength(120)]],
      estado: ['ACTIVO', [Validators.required]]
    });
  }

  private escucharCambioTipoDoc(): void {
    this.clienteForm.get('tipo_doc')?.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((tipoDoc: string) => {
        const numDocControl = this.clienteForm.get('num_doc');
        if (tipoDoc === 'RUC') {
          numDocControl?.setValidators([
            Validators.required,
            Validators.pattern(/^(10|15|17|20)[0-9]{9}$/)
          ]);
        } else {
          numDocControl?.setValidators([
            Validators.required,
            Validators.pattern(/^[0-9]{8}$/)
          ]);
        }
        numDocControl?.updateValueAndValidity();
        this.ultimaConsulta = '';
        this.documentoIncorrecto = false;
        this.avisoDocumento.set('');
        this.errorDocumento.set('');
      });
  }

  soloNumeros(event: KeyboardEvent): void {
    if (event.key === 'Backspace' || event.key === 'Tab' || event.key === 'Delete' || event.key.startsWith('Arrow')) {
      return;
    }
    if (!/^[0-9]$/.test(event.key)) {
      event.preventDefault();
    }
  }

  buscarDocumento(): void {
    const tipo = this.clienteForm.get('tipo_doc')?.value === 'RUC' ? 'RUC' : 'DNI';
    const numero = String(this.clienteForm.get('num_doc')?.value ?? '').replace(/\D/g, '');
    this.clienteForm.get('num_doc')?.setValue(numero, { emitEvent: false });

    const largo = tipo === 'RUC' ? 11 : 8;
    if (numero.length !== largo || numero === this.ultimaConsulta) {
      if (numero.length < largo) {
        this.documentoIncorrecto = false;
        this.avisoDocumento.set('');
        this.errorDocumento.set('');
      }
      return;
    }

    this.ultimaConsulta = numero;
    this.errorDocumento.set('');
    this.avisoDocumento.set('Buscando datos...');

    const alFallar = (err: HttpErrorResponse) => {
      this.marcarDocumentoIncorrecto(extraerMensajeError(err, `El ${tipo} es incorrecto.`));
    };

    if (tipo === 'RUC') {
      this.consulta.ruc(numero).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (datos) => {
          if (this.clienteForm.get('num_doc')?.value !== numero) {
            return;
          }
          if (!datos.razonSocial) {
            this.marcarDocumentoIncorrecto('El RUC es incorrecto.');
            return;
          }
          this.documentoIncorrecto = false;
          this.clienteForm.patchValue({
            nombres: datos.razonSocial,
            direccion: datos.direccion || this.clienteForm.get('direccion')?.value
          });
          this.avisoDocumento.set('Datos encontrados. Revise el nombre antes de guardar.');
        },
        error: (err) => {
          if (this.clienteForm.get('num_doc')?.value === numero) {
            alFallar(err);
          }
        }
      });
      return;
    }

    this.consulta.dni(numero).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (datos) => {
        if (this.clienteForm.get('num_doc')?.value !== numero) {
          return;
        }
        if (!datos.nombreCompleto) {
          this.marcarDocumentoIncorrecto('El DNI es incorrecto.');
          return;
        }
        this.documentoIncorrecto = false;
        this.clienteForm.patchValue({ nombres: datos.nombreCompleto });
        this.avisoDocumento.set('Datos encontrados. Revise el nombre antes de guardar.');
      },
      error: (err) => {
        if (this.clienteForm.get('num_doc')?.value === numero) {
          alFallar(err);
        }
      }
    });
  }

  private marcarDocumentoIncorrecto(mensaje: string): void {
    this.avisoDocumento.set('');
    this.documentoIncorrecto = true;
    this.clienteForm.patchValue({ nombres: '' });
    this.errorDocumento.set(mensaje);
  }

  guardar(): void {
    if (this.documentoIncorrecto) {
      const tipo = this.clienteForm.get('tipo_doc')?.value === 'RUC' ? 'RUC' : 'DNI';
      this.errorDocumento.set(`El ${tipo} es incorrecto.`);
      return;
    }
    if (this.clienteForm.invalid) {
      this.clienteForm.markAllAsTouched();
      return;
    }
    this.alGuardar.emit(this.clienteForm.getRawValue());
  }

  resetearFormulario(): void {
    this.ultimaConsulta = '';
    this.documentoIncorrecto = false;
    this.avisoDocumento.set('');
    this.errorDocumento.set('');
    this.clienteForm.reset({
      tipo_doc: 'DNI',
      estado: 'ACTIVO'
    });
  }
}

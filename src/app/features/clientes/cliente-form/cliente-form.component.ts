import { Component, EventEmitter, Input, OnInit, Output, OnChanges, SimpleChanges, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Cliente } from '../modelos/cliente.model';

@Component({
  selector: 'app-cliente-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './cliente-form.component.html',
  styleUrl: './cliente-form.component.css'
})
export class ClienteFormComponent implements OnInit, OnChanges {
  private fb = inject(FormBuilder);

  @Input() clienteParaEditar: Cliente | null = null;
  @Output() alGuardar = new EventEmitter<Cliente>();

  clienteForm!: FormGroup;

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
      } else {
        this.resetearFormulario();
      }
    }
  }

private initForm(): void {
    this.clienteForm = this.fb.group({
      id_cliente: [{ value: null, disabled: true }],
      tipo_doc: ['DNI', [Validators.required]],
      // Inicia con patrón de DNI: 8 dígitos (empezando del 0 al 7)
      num_doc: ['', [Validators.required, Validators.pattern(/^[0-7][0-9]{7}$/)]],
      nombres: ['', [Validators.required, Validators.maxLength(150)]],
      // Celular peruano: empieza con 9 + 8 dígitos
      telefono: ['', [Validators.required, Validators.pattern(/^9[0-9]{8}$/)]],
      direccion: ['', [Validators.required, Validators.maxLength(200)]],
      email: ['', [Validators.required, Validators.email, Validators.maxLength(120)]],
      estado: ['ACTIVO', [Validators.required]]
    });
  }

  private escucharCambioTipoDoc(): void {
    this.clienteForm.get('tipo_doc')?.valueChanges.subscribe((tipoDoc: string) => {
      const numDocControl = this.clienteForm.get('num_doc');
      
      if (tipoDoc === 'RUC') {
        // RUC SUNAT: 11 dígitos iniciando en 10, 15, 17 o 20
        numDocControl?.setValidators([
          Validators.required, 
          Validators.pattern(/^(10|15|17|20)[0-9]{9}$/)
        ]);
      } else {
        // DNI RENIEC: 8 dígitos iniciando de 0 a 7
        numDocControl?.setValidators([
          Validators.required, 
          Validators.pattern(/^[0-7][0-9]{7}$/)
        ]);
      }
      
      numDocControl?.updateValueAndValidity();
    });
  }

  soloNumeros(event: KeyboardEvent): void {
    const charCode = event.key ? event.key.charCodeAt(0) : event.keyCode;
    if (event.key === 'Backspace' || event.key === 'Tab' || event.key === 'Delete' || event.key.startsWith('Arrow')) {
      return;
    }
    if (charCode < 48 || charCode > 57) {
      event.preventDefault();
    }
  }

  guardar(): void {
    if (this.clienteForm.invalid) {
      this.clienteForm.markAllAsTouched();
      return;
    }
    const valoresForm = this.clienteForm.getRawValue();
    this.alGuardar.emit(valoresForm);
  }

  resetearFormulario(): void {
    this.clienteForm.reset({
      tipo_doc: 'DNI',
      estado: 'ACTIVO'
    });
  }
}
import {  Component, ElementRef, ViewChild, OnInit , ChangeDetectionStrategy } from '@angular/core';
import { Title, Meta } from '@angular/platform-browser';
import { SharedModule } from '../../../../../../shared/shared-module';
import Swal from 'sweetalert2';
import { HttpClient } from '@angular/common/http';
import { FormGroup, FormControl, Validators } from '@angular/forms';
import { TransferEpsS } from '../../services/transfer-eps-s/transfer-eps-s';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-form-transfer-request',
  imports: [
    SharedModule
  ],
  templateUrl: './form-transfer-request.html',
  styleUrl: './form-transfer-request.css'
} )
export class FormTransferRequest implements OnInit {
  formtraslados!: FormGroup;
  fileName: string = '';
  // Subimos el archivo como multipart al backend; gestion_documental se
  // encarga del almacenamiento. Ya no se hace base64 en el cliente.
  selectedFile: File | null = null;

  @ViewChild('fileInput') fileInput!: ElementRef;

  constructor(
    private http: HttpClient,
    private transferEpsService: TransferEpsS,
    private titleService: Title,
    private metaService: Meta
  ) {
    this.formtraslados = new FormGroup({
      numero_cedula: new FormControl('', [Validators.required]),
      eps_a_trasladar: new FormControl('', [Validators.required]),
    });
  }

  ngOnInit(): void {
    this.titleService.setTitle('Solicitud de Traslado EPS | Gestión Gerencial');
    this.metaService.updateTag({ name: 'description', content: 'Formulario oficial para solicitar traslado de EPS. Trámite seguro y eficiente.' });
    this.metaService.updateTag({ name: 'robots', content: 'noindex, nofollow' });
  }

  uploadFile(event: Event): void {
    const element = event.target as HTMLInputElement;
    const fileList: FileList | null = element.files;
    if (fileList && fileList.length > 0) {
      const file = fileList[0];
      // Validación rápida en cliente. El backend valida MIME real + tamaño + cifrado.
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const allowed = ['pdf', 'png', 'jpg', 'jpeg'];
      if (!allowed.includes(ext)) {
        Swal.fire({
          icon: 'error',
          title: 'Archivo no permitido',
          text: 'Solo se aceptan archivos PDF/PNG/JPG.',
        });
        element.value = '';
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        Swal.fire({
          icon: 'error',
          title: 'Archivo demasiado grande',
          text: 'El archivo supera el límite de 5 MB.',
        });
        element.value = '';
        return;
      }
      this.fileName = file.name;
      this.selectedFile = file;
    }
  }

  enviarSolicitudTraslado(): void {
    // Validar que el formulario sea válido
    if (this.formtraslados.invalid) {
      this.formtraslados.markAllAsTouched(); // Mostrar errores visualmente
      Swal.fire({
        icon: 'error',
        title: 'Formulario incompleto',
        text: 'Por favor, complete todos los campos obligatorios.',
      });
      return;
    }

    if (!this.selectedFile) {
      Swal.fire({
        icon: 'warning',
        title: 'Archivo requerido',
        text: 'Por favor adjunte el documento de solicitud de traslado.',
      });
      return;
    }

    // Antes se comprobaba aquí que la cédula existiera, llamando a
    // /contratacion/buscarCandidato/{cedula}. Esa ruta devuelve la ficha COMPLETA del
    // candidato y no es anónima: desde este formulario público daba 401, y el catch
    // mostraba "el usuario no existe" a todo el mundo — el formulario llevaba tiempo sin
    // poder enviarse. La comprobación se movió al backend, dentro de la propia creación
    // del traslado, que es donde puede hacerse sin exponer el expediente de nadie.
    this.enviarDatos();
  }

  enviarDatos(): void {
    Swal.fire({
      title: 'Enviando',
      html: 'Por favor, espere...',
      icon: 'info',
      allowOutsideClick: false,
      showConfirmButton: false,
      didOpen: () => {
        Swal.showLoading();
      }
    });

    const formData = new FormData();
    formData.append('numero_cedula', this.formtraslados.get('numero_cedula')?.value);
    formData.append('eps_a_trasladar', this.formtraslados.get('eps_a_trasladar')?.value);
    if (this.selectedFile) {
      // El backend lee request.FILES.get('solicitud_traslado') y crea el
      // Document en gestion_documental directamente (sin base64).
      formData.append('solicitud_traslado', this.selectedFile, this.selectedFile.name);
    }

    this.transferEpsService.enviarSolicitudTraslado(formData).subscribe({
      next: (resp: any) => {
        Swal.close();
        // No todo 2xx es una solicitud nueva. Cuando ya hay una del mismo mes para esa
        // cédula y EPS, el backend responde 200 con un `message` explicándolo y NO crea
        // nada; antes se ignoraba la respuesta y se decía "enviada correctamente" igual,
        // así que la persona creía haber radicado una segunda solicitud que nunca existió.
        // `codigo_traslado` solo viene cuando de verdad se creó.
        const creada = resp?.codigo_traslado != null;
        Swal.fire({
          icon: creada ? 'success' : 'info',
          title: creada ? 'Solicitud enviada' : 'Ya tienes una solicitud en curso',
          text: resp?.message || 'Su solicitud de traslado ha sido enviada correctamente.'
        });
      },
      error: (error) => {
        Swal.close();
        // El mensaje sale del backend, que es quien sabe qué pasó: cédula no registrada
        // (404), datos incompletos (400) o una solicitud repetida. Antes se respondía
        // siempre "solo se puede hacer una solicitud a la vez", que era falso en casi
        // todos los casos y dejaba a la persona sin saber qué corregir.
        const msg: string =
          error?.error?.error ||
          error?.error?.message ||
          'No fue posible enviar la solicitud. Intenta de nuevo en unos minutos.';
        Swal.fire({ icon: 'error', title: 'No se pudo enviar', text: msg });
      }
    });
  }

}

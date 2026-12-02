import { 
    Component, ViewChild, ElementRef, AfterViewInit, OnDestroy, Output, EventEmitter, HostListener, OnInit
, ChangeDetectionStrategy } from '@angular/core';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import SignaturePad from 'signature_pad';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
    selector: 'app-full-screen-signature',
    standalone: true,
    imports: [MatButtonModule, MatIconModule],
    templateUrl: './full-screen-signature.component.html',
    styleUrls: ['./full-screen-signature.component.css']
} )
export class FullScreenSignatureComponent implements OnInit, AfterViewInit, OnDestroy {
    @Output() save = new EventEmitter<string>(); // Emits base64 string
    @Output() cancel = new EventEmitter<void>();

    @ViewChild('sigCanvas', { static: true }) sigCanvas!: ElementRef<HTMLCanvasElement>;

    private pad!: SignaturePad;
    isEmpty = true;
    canUndo = false;
    showGuide = true; // Mostrar guía al inicio

    constructor() { }

    hideGuide() {
        this.showGuide = false;
    }

    ngOnInit(): void {
        // Bloquear scroll del body para evitar que se mueva la página al firmar
        document.body.style.overflow = 'hidden';
    }

    ngAfterViewInit(): void {
        // Inicializar SignaturePad
        // Trazo parejo (oficina APOYO, 2026-11-10: firmas muy negras y gruesas): SignaturePad
        // engruesa la línea cuando el dedo va despacio, y con 1.5-3.5 px los arranques, finales y
        // curvas salían 2,3 veces más gruesos que el resto. 1.6-2.2 px CSS deja una variación de
        // bolígrafo (1,4x) con ~1,9 px de media, la línea de la firma de TesoroApp (2,2 px). Es lo
        // que se ve en pantalla: el PNG que se guarda se redibuja con grosor fijo (exportarFirma).
        // Tinta azul-negra, la misma de la firma electrónica (ms-templates).
        this.pad = new SignaturePad(this.sigCanvas.nativeElement, {
            minWidth: 1.6,
            maxWidth: 2.2,
            penColor: '#1b2233',
            throttle: 16,
            backgroundColor: 'rgba(255, 255, 255, 1)'
        });

        // Ocultar guía al empezar a trazar
        this.pad.addEventListener('beginStroke', () => {
            this.hideGuide();
        });

        // Ajuste inicial
        this.resizeCanvas();

        // Doble check por animaciones
        setTimeout(() => this.resizeCanvas(), 100);
        setTimeout(() => this.resizeCanvas(), 500);

        // Bind eventos
        const anyPad = this.pad as any;
        const endHandler = () => this.updateState();
        if (typeof anyPad.addEventListener === 'function') {
            anyPad.addEventListener('endStroke', endHandler);
        } else {
            anyPad.onEnd = endHandler;
        }
    }

    ngOnDestroy(): void {
        // Restaurar scroll
        document.body.style.overflow = '';

        if (this.pad) {
            this.pad.off();
        }
    }

    @HostListener('window:resize')
    onResize() {
        this.resizeCanvas();
    }

    private resizeCanvas(): void {
        const canvas = this.sigCanvas.nativeElement;
        const wrapper = canvas.parentElement as HTMLElement;

        if (!wrapper.offsetWidth) return;

        // Queremos máxima resolución
        const ratio = Math.max(window.devicePixelRatio || 1, 1);

        // Dimensiones del contenedor (que ya estará rotado o ajustado por CSS)
        const w = wrapper.offsetWidth;
        const h = wrapper.offsetHeight;

        canvas.width = Math.floor(w * ratio);
        canvas.height = Math.floor(h * ratio);
        canvas.style.width = w + 'px';
        canvas.style.height = h + 'px';

        const ctx = canvas.getContext('2d');
        if (ctx) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.scale(ratio, ratio);
        }

        // Limpiar al redimensionar (comportamiento estándar simple)
        // Si se desea conservar, habría que guardar data y redibujar
        // this.pad.clear(); // Opcional: comentar si queremos intentar preservar, pero suele distorsionarse
        this.updateState();
    }

    clear(): void {
        this.pad.clear();
        this.updateState();
    }

    undo(): void {
        const data = this.pad.toData();
        if (data.length > 0) {
            data.pop();
            this.pad.fromData(data);
            this.updateState();
        }
    }

    onSave(): void {
        if (this.pad.isEmpty()) return;
        
        const dataUrl = this.exportarFirma();
        
        this.save.emit(dataUrl);
        this.pad.clear(); // Limpiar después de guardar por seguridad
    }

    /**
     * PNG de la firma (fondo blanco, recortada al trazo con margen) redibujado desde los PUNTOS del
     * trazo con un grosor FIJO, como la firma electrónica de ms-templates (FirmaPaginas, exportar):
     * los puntos se escalan para caber en 870x270 px y se trazan con 6 px, y se recorta a la tinta con
     * 12 px de margen. Así, puesta en un hueco de firma (3:1, "contain"), la línea sale igual que en la
     * firma electrónica: 1 pt en un hueco de 150x50 pt.
     *
     * Antes se recortaba el lienzo tal cual: una firma chica quedaba en una imagen chica que el
     * documento agrandaba hasta llenar el hueco, y la línea salía 3 a 5 veces más gruesa (oficina
     * APOYO, 2026-11-10: firmas muy negras y gruesas).
     */
    private exportarFirma(): string {
        const GROSOR = 6, MARGEN = 12, MAX_ESCALA = 12;
        const grupos = this.pad.toData();
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const g of grupos) {
            for (const p of g.points) {
                if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
                if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
            }
        }
        const lienzo = this.sigCanvas.nativeElement;
        if (!isFinite(x0)) return lienzo.toDataURL('image/png');

        // La curva no sale de la caja de sus puntos; la punta redonda suma GROSOR / 2 por lado.
        const bw = x1 - x0, bh = y1 - y0;
        const k = Math.min(MAX_ESCALA, bw > 0 ? (900 - 2 * MARGEN - GROSOR) / bw : MAX_ESCALA,
            bh > 0 ? (300 - 2 * MARGEN - GROSOR) / bh : MAX_ESCALA);
        const borde = MARGEN + GROSOR / 2;
        const out = document.createElement('canvas');
        out.width = Math.ceil(bw * k + 2 * borde);
        out.height = Math.ceil(bh * k + 2 * borde);
        const ctx = out.getContext('2d');
        if (!ctx) return lienzo.toDataURL('image/png');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.lineWidth = GROSOR;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#1b2233';
        for (const g of grupos) {
            const t = g.points.map(p => ({ x: (p.x - x0) * k + borde, y: (p.y - y0) * k + borde }));
            if (!t.length) continue;
            // Suavizado por los puntos medios, el mismo de la firma electrónica.
            ctx.beginPath();
            ctx.moveTo(t[0].x, t[0].y);
            if (t.length === 1) ctx.lineTo(t[0].x + 0.1, t[0].y);
            for (let i = 1; i < t.length - 1; i++) {
                ctx.quadraticCurveTo(t[i].x, t[i].y, (t[i].x + t[i + 1].x) / 2, (t[i].y + t[i + 1].y) / 2);
            }
            if (t.length > 1) ctx.lineTo(t[t.length - 1].x, t[t.length - 1].y);
            ctx.stroke();
        }
        return out.toDataURL('image/png');
    }

    onCancel(): void {
        this.cancel.emit();
    }

    private updateState() {
        this.isEmpty = this.pad.isEmpty();
        this.canUndo = this.pad.toData().length > 0;
    }
}

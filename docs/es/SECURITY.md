[English](../../SECURITY.md) · [Português](../pt-BR/SECURITY.md) · **Español**

# Política de seguridad

sCenter corre con acceso a servidores, así que las fallas de seguridad se
tratan con prioridad.

## Versiones con soporte

Las correcciones de seguridad salen para la **versión más reciente**
publicada en [Releases](https://github.com/silastammerik/scenter/releases).
Si usas una versión antigua, actualiza antes de reportar.

## Cómo reportar una vulnerabilidad

**No abras un issue público ni un PR, ni comentes en redes sociales** sobre
una falla que todavía no está corregida.

Envía un email a **[silas@tammerik.com](mailto:silas@tammerik.com)** con el
asunto empezando por `[sCenter security]`.

Incluye, si es posible:

- qué permite hacer la falla (impacto);
- paso a paso para reproducirla, o una prueba de concepto;
- versión de sCenter y tipo de instalación (self-hosted o scenter.cloud);
- componente afectado (backend, frontend, agent, imagen Docker);
- cómo prefieres que te den crédito, si lo quieres.

No envíes datos reales de terceros. Usa datos de prueba en la demostración.

## Qué esperar

1. Confirmación de recepción.
2. Evaluación del reporte y, si se confirma, corrección en una nueva versión.
3. Divulgación de la falla después de que la corrección esté publicada, con
   crédito a quien la reportó (si la persona quiere).

El proyecto lo mantiene una sola persona, así que los plazos son de mejor
esfuerzo. Pedimos que la falla se mantenga en reserva hasta que salga la
corrección.

## Alcance

**Dentro del alcance**

- código de este repositorio (backend, frontend, agent, tipos);
- archivos de instalación (`docker-compose*.yml`, Dockerfiles, script de
  instalación del agent);
- el servicio [scenter.cloud](https://scenter.cloud).

**Fuera del alcance**

- fallas que dependen de una configuración insegura hecha por quien instaló
  (por ejemplo, contraseña débil o `JWT_SECRET` expuesto);
- vulnerabilidades en dependencias sin demostración de impacto en sCenter
  (para esas, basta un issue común);
- ataques de denegación de servicio por volumen, ingeniería social y spam.

## Pruebas

Prueba solo en instalaciones tuyas. En scenter.cloud, no accedas a datos de
otras cuentas, no degrades el servicio y detente al confirmar la falla.

## Para quien instala (self-hosted)

- Define `JWT_SECRET` y `POSTGRES_PASSWORD` fuertes y únicos.
- Publica el panel solamente por HTTPS.
- No expongas Postgres ni Redis a internet.
- Mantén sCenter actualizado con la última versión.

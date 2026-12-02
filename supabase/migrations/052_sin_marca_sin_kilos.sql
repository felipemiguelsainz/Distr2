-- ============================================================
-- 052 — Los artículos "Sin Marca" no suman kilos
-- ============================================================
-- Son material de punto de venta (botellas, vasos, moldes, racks, exhibidores...)
-- que el ERP factura a $0-4 pero con kilos. Inflaban Beverages/Biscuits (nov-26:
-- +1.953 kg y +635 kg) y no cuentan en el sell out de Mondelez.
-- El kilo original queda en ventas.kilos_erp para poder revertir.
-- ============================================================
CREATE OR REPLACE FUNCTION aplicar_gramaje()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn$
DECLARE
  f NUMERIC;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.kilos IS NOT DISTINCT FROM OLD.kilos THEN
    RETURN NEW;
  END IF;
  IF NEW.marca = 'Sin Marca' THEN
    IF NEW.kilos <> 0 THEN
      NEW.kilos_erp := NEW.kilos;
      NEW.kilos     := 0;
    END IF;
    RETURN NEW;
  END IF;
  SELECT factor INTO f FROM gramaje_sku WHERE sku = NEW.sku;
  IF f IS NULL THEN
    NEW.kilos_erp := NULL;
  ELSE
    NEW.kilos_erp := NEW.kilos;
    NEW.kilos     := NEW.kilos * f;
  END IF;
  RETURN NEW;
END;
$fn$;

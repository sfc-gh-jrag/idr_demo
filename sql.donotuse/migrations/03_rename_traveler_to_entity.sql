-- =====================================================
-- RENAME TRAVELER_IDENTIFIERS TO IDR_CORE_ENTITY_IDENTIFIERS
-- Makes the table name domain-agnostic for multi-industry support
-- =====================================================

-- 1. Rename the table
ALTER TABLE IDR_DEMO.SILVER.TRAVELER_IDENTIFIERS 
    RENAME TO IDR_DEMO.SILVER.IDR_CORE_ENTITY_IDENTIFIERS;

-- 2. Verify
SELECT 'IDR_CORE_ENTITY_IDENTIFIERS' AS TABLE_NAME, COUNT(*) AS ROW_COUNT 
FROM IDR_DEMO.SILVER.IDR_CORE_ENTITY_IDENTIFIERS;

CREATE OR REPLACE PROCEDURE IDR_DEMO.SILVER.SP_RUN_MATCHING()
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS '
    var q = String.fromCharCode(39);

    // Set context
    snowflake.execute({sqlText: "USE DATABASE IDR_DEMO"});
    snowflake.execute({sqlText: "USE SCHEMA SILVER"});

    // Get the batch start time from IDR_CORE_PROCESS_STATE table (last successful run)
    var batchTimeResult = snowflake.execute({sqlText: 
        "SELECT COALESCE(" +
        "  (SELECT TO_VARCHAR(LAST_RUN_AT, ''YYYY-MM-DD HH24:MI:SS.FF3'') " +
        "   FROM IDR_DEMO.SILVER.IDR_CORE_PROCESS_STATE " +
        "   WHERE PROCESS_NAME = ''SP_RUN_MATCHING'' AND LAST_RUN_STATUS = ''SUCCESS''), " +
        "  ''2000-01-01 00:00:00.000''" +
        ")"
    });
    batchTimeResult.next();
    var batchStartTime = batchTimeResult.getColumnValue(1);

    // Count new links to process
    var newCountResult = snowflake.execute({sqlText:
        "SELECT COUNT(DISTINCT source_record_id) FROM IDR_DEMO.SILVER.IDR_CORE_IDENTIFIER_LINK " +
        "WHERE created_at >= ''" + batchStartTime + "'' AND is_active = TRUE"
    });
    newCountResult.next();
    var newSourceCount = newCountResult.getColumnValue(1);

    if (newSourceCount === 0) {
        return "No new source records to match";
    }

    snowflake.log("info", "SP_RUN_MATCHING: Processing " + newSourceCount + " new sources since " + batchStartTime);

    // =========================================================================
    // STEP 1: Deactivate matches for links that are no longer active
    // =========================================================================
    snowflake.execute({sqlText:
        "UPDATE IDR_DEMO.SILVER.IDR_CORE_MATCH_RESULTS " +
        "SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP() " +
        "WHERE is_active = TRUE AND (" +
        "    new_source_record_id IN (SELECT source_record_id FROM IDR_DEMO.SILVER.IDR_CORE_IDENTIFIER_LINK WHERE is_active = FALSE) " +
        "    OR matched_source_record_id IN (SELECT source_record_id FROM IDR_DEMO.SILVER.IDR_CORE_IDENTIFIER_LINK WHERE is_active = FALSE)" +
        ")"
    });

    // =========================================================================
    // STEP 2: Build source-to-attributes view for matching
    // This pivots identifiers back into a row-per-source format for rule matching
    // =========================================================================
    snowflake.execute({sqlText: `
        CREATE OR REPLACE TEMPORARY TABLE _source_attributes AS
        WITH source_identifiers AS (
            SELECT 
                l.source_record_id,
                l.source_type,
                e.identifier_type,
                e.identifier_value,
                e.identifier_value_normalized,
                e.identifier_id
            FROM IDR_DEMO.SILVER.IDR_CORE_IDENTIFIER_LINK l
            JOIN IDR_DEMO.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e ON l.identifier_id = e.identifier_id
            WHERE l.is_active = TRUE AND e.is_active = TRUE
        ),
        aggregated AS (
            SELECT 
                source_record_id,
                source_type,
                MAX(CASE WHEN identifier_type = ''LOYALTY_ID'' THEN identifier_value_normalized END) AS loyalty_id,
                MAX(CASE WHEN identifier_type = ''EMAIL'' THEN identifier_value_normalized END) AS email,
                MAX(CASE WHEN identifier_type = ''PHONE'' THEN identifier_value_normalized END) AS phone,
                MAX(CASE WHEN identifier_type = ''PNR'' THEN identifier_value_normalized END) AS pnr,
                MAX(CASE WHEN identifier_type = ''PASSPORT'' THEN identifier_value_normalized END) AS passport,
                MAX(CASE WHEN identifier_type = ''NAME_FIRST'' THEN identifier_value_normalized END) AS first_name,
                MAX(CASE WHEN identifier_type = ''NAME_LAST'' THEN identifier_value_normalized END) AS last_name,
                MAX(CASE WHEN identifier_type = ''NAME_FIRST'' THEN identifier_value END) AS first_name_original,
                MAX(CASE WHEN identifier_type = ''DOB'' THEN TRY_TO_DATE(identifier_value_normalized) END) AS date_of_birth,
                MAX(CASE WHEN identifier_type = ''GENDER'' THEN identifier_value_normalized END) AS gender,
                CONCAT(
                    COALESCE(MAX(CASE WHEN identifier_type = ''NAME_FIRST'' THEN identifier_value_normalized END), ''''), '' '',
                    COALESCE(MAX(CASE WHEN identifier_type = ''NAME_LAST'' THEN identifier_value_normalized END), '''')
                ) AS full_name
            FROM source_identifiers
            GROUP BY source_record_id, source_type
        )
        SELECT 
            a.*,
            COALESCE(nm.canonical_name, a.first_name) AS first_name_canonical
        FROM aggregated a
        LEFT JOIN IDR_DEMO.SILVER.IDR_CORE_NICKNAME_MAP nm ON nm.nickname = a.first_name
    `});

    // Create temp table for new sources
    snowflake.execute({sqlText: `
        CREATE OR REPLACE TEMPORARY TABLE _new_sources AS
        SELECT DISTINCT source_record_id
        FROM IDR_DEMO.SILVER.IDR_CORE_IDENTIFIER_LINK
        WHERE created_at >= ''` + batchStartTime + `'' AND is_active = TRUE
    `});

    // =========================================================================
    // STEP 3: Build matching queries from rules
    // =========================================================================
    var rulesResult = snowflake.execute({sqlText:
        "SELECT rule_id, rule_name, match_type, anchor_field, exact_match_fields, " +
        "       fuzzy_match_field, fuzzy_algorithm, fuzzy_threshold, base_score, " +
        "       require_cross_source, require_different_record, rule_priority " +
        "FROM IDR_DEMO.APP.IDR_MATCHING_RULES " +
        "WHERE is_active = TRUE " +
        "ORDER BY rule_priority"
    });

    var unionParts = [];

    while (rulesResult.next()) {
        var ruleId = rulesResult.getColumnValue(1);
        var ruleName = rulesResult.getColumnValue(2);
        var matchType = rulesResult.getColumnValue(3);
        var anchorField = rulesResult.getColumnValue(4);
        var exactMatchFields = rulesResult.getColumnValue(5);
        var fuzzyMatchField = rulesResult.getColumnValue(6);
        var fuzzyAlgorithm = rulesResult.getColumnValue(7) || "NONE";
        var fuzzyThreshold = rulesResult.getColumnValue(8) || 0.85;
        var baseScore = rulesResult.getColumnValue(9) || 0.9;
        var requireCrossSource = rulesResult.getColumnValue(10);
        var requireDifferentRecord = rulesResult.getColumnValue(11);
        var rulePriority = rulesResult.getColumnValue(12);

        if (matchType === "HOUSEHOLD") continue;

        // Map anchor field to column name
        var anchorCol = anchorField ? anchorField.toLowerCase() : null;
        if (!anchorCol) continue;

        // Build join conditions
        var joinConditions = [];

        // Anchor field match (e.g., same email, same phone, same loyalty_id)
        joinConditions.push("a." + anchorCol + " = b." + anchorCol);
        joinConditions.push("a." + anchorCol + " IS NOT NULL");

        // Exact match fields
        if (exactMatchFields) {
            var fields = exactMatchFields.split('','');
            for (var i = 0; i < fields.length; i++) {
                var field = fields[i].trim().toLowerCase();
                joinConditions.push("a." + field + " = b." + field);
                joinConditions.push("a." + field + " IS NOT NULL");
            }
        }

        // Fuzzy matching - FIX: use && instead of &
        var scoreExpr = baseScore.toString();
        if (fuzzyMatchField && fuzzyAlgorithm !== "NONE") {
            var fuzzyCol = fuzzyMatchField.toLowerCase();
            if (fuzzyAlgorithm === "CANONICAL") {
                // Nickname matching - use canonical name
                joinConditions.push("a.first_name_canonical = b.first_name_canonical");
                joinConditions.push("a.first_name_canonical IS NOT NULL");
            } else if (fuzzyAlgorithm === "JARO_WINKLER") {
                // Jaro-Winkler similarity
                if (fuzzyCol === "full_name") {
                    joinConditions.push("IDR_DEMO.SILVER.JARO_WINKLER_SIMILARITY(a.full_name, b.full_name) >= " + fuzzyThreshold);
                    scoreExpr = "IDR_DEMO.SILVER.JARO_WINKLER_SIMILARITY(a.full_name, b.full_name)";
                } else {
                    joinConditions.push("IDR_DEMO.SILVER.JARO_WINKLER_SIMILARITY(a." + fuzzyCol + ", b." + fuzzyCol + ") >= " + fuzzyThreshold);
                    scoreExpr = "IDR_DEMO.SILVER.JARO_WINKLER_SIMILARITY(a." + fuzzyCol + ", b." + fuzzyCol + ")";
                }
            }
        }

        // Cross-source requirement
        if (requireCrossSource) {
            joinConditions.push("a.source_type != b.source_type");
        }

        // Different record requirement
        joinConditions.push("a.source_record_id < b.source_record_id");

        // At least one must be new
        joinConditions.push("(a.source_record_id IN (SELECT source_record_id FROM _new_sources) " +
                           "OR b.source_record_id IN (SELECT source_record_id FROM _new_sources))");

        // FIX: Use proper identifier format for identifier_1 and identifier_2
        var anchorUpper = anchorField.toUpperCase();
        var selectSql = 
            "SELECT " +
            "    a.source_record_id AS new_source_record_id, " +
            "    b.source_record_id AS matched_source_record_id, " +
            "    " + q + ruleId + q + " AS rule_name, " +
            "    " + scoreExpr + " AS match_score, " +
            "    CASE WHEN a.source_type = ''LOYALTY'' THEN ''LM'' ELSE ''BK'' END || ''-'' || a.source_record_id || ''-'' || " + q + anchorUpper + q + " AS identifier_1, " +
            "    CASE WHEN b.source_type = ''LOYALTY'' THEN ''LM'' ELSE ''BK'' END || ''-'' || b.source_record_id || ''-'' || " + q + anchorUpper + q + " AS identifier_2, " +
            "    " + rulePriority + " AS rule_priority " +
            "FROM _source_attributes a " +
            "JOIN _source_attributes b ON " + joinConditions.join(" AND ");

        unionParts.push(selectSql);
    }

    if (unionParts.length === 0) {
        return "No active matching rules found";
    }

    // =========================================================================
    // STEP 4: Execute matching with deduplication (keep highest priority match per pair)
    // =========================================================================
    var matchSql = `
        INSERT INTO IDR_DEMO.SILVER.IDR_CORE_MATCH_RESULTS 
        (new_source_record_id, matched_source_record_id, rule_name, match_score, identifier_1, identifier_2)
        WITH all_matches AS (
            ` + unionParts.join(" UNION ALL ") + `
        ),
        ranked AS (
            SELECT 
                new_source_record_id,
                matched_source_record_id,
                rule_name,
                match_score,
                identifier_1,
                identifier_2,
                ROW_NUMBER() OVER (
                    PARTITION BY new_source_record_id, matched_source_record_id 
                    ORDER BY rule_priority ASC, match_score DESC
                ) AS rn
            FROM all_matches
        )
        SELECT 
            new_source_record_id,
            matched_source_record_id,
            rule_name,
            match_score,
            identifier_1,
            identifier_2
        FROM ranked
        WHERE rn = 1
        AND NOT EXISTS (
            SELECT 1 FROM IDR_DEMO.SILVER.IDR_CORE_MATCH_RESULTS mr
            WHERE mr.new_source_record_id = ranked.new_source_record_id
              AND mr.matched_source_record_id = ranked.matched_source_record_id
              AND mr.is_active = TRUE
        )
    `;

    var matchResult = snowflake.execute({sqlText: matchSql});
    var newMatches = matchResult.getNumRowsAffected();

    snowflake.log("info", "SP_RUN_MATCHING: " + newMatches + " new matches found");

    // =========================================================================
    // STEP 5: Update process state
    // =========================================================================
    snowflake.execute({sqlText:
        "MERGE INTO IDR_DEMO.SILVER.IDR_CORE_PROCESS_STATE tgt " +
        "USING (SELECT ''SP_RUN_MATCHING'' AS process_name) src " +
        "ON tgt.process_name = src.process_name " +
        "WHEN MATCHED THEN UPDATE SET " +
        "    last_run_at = CURRENT_TIMESTAMP(), " +
        "    last_run_status = ''SUCCESS'', " +
        "    last_run_details = PARSE_JSON(''{\\"new_matches\\": " + newMatches + ", \\"new_sources\\": " + newSourceCount + "}'') " +
        "WHEN NOT MATCHED THEN INSERT (process_name, last_run_at, last_run_status, last_run_details) " +
        "VALUES (''SP_RUN_MATCHING'', CURRENT_TIMESTAMP(), ''SUCCESS'', PARSE_JSON(''{\\"new_matches\\": " + newMatches + ", \\"new_sources\\": " + newSourceCount + "}''))"
    });

    // Cleanup
    snowflake.execute({sqlText: "DROP TABLE IF EXISTS _source_attributes"});
    snowflake.execute({sqlText: "DROP TABLE IF EXISTS _new_sources"});

    // Get total active matches
    var totalResult = snowflake.execute({sqlText:
        "SELECT COUNT(*) FROM IDR_DEMO.SILVER.IDR_CORE_MATCH_RESULTS WHERE is_active = TRUE"
    });
    totalResult.next();
    var totalMatches = totalResult.getColumnValue(1);

    return "New sources: " + newSourceCount + ", Identity matches: " + newMatches + ", Total active: " + totalMatches;
';

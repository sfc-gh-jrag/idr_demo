# Subscriber 360 - Data Prerequisites

## Current Setup

The `subscriber_schema.sql` creates CONTENT and ENGAGEMENT tables in the
SUBSCRIBER schema and populates them from `IDR_DEMO.BRONZE.BOOKING` and
`IDR_DEMO.BRONZE.FLIGHT`.

## Load Order

1. Ensure Travel 360 bronze data is loaded (BOOKING, FLIGHT tables populated)
2. Run `subscriber_schema.sql` against the target database
3. Tables will be created in `<DB>.SUBSCRIBER` schema

## Future: Native Sources

Replace the INSERT...SELECT bridge with direct data ingestion from
subscriber/engagement platforms (e.g., streaming service event logs,
content catalog APIs).

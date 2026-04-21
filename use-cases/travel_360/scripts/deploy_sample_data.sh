#!/bin/bash
# ============================================================================
# IDR Demo: Sample Data Deployment Script
# ============================================================================
# Orchestrates: pip install → generate CSVs → upload to stage → run SQL
#
# Usage:
#   ./scripts/deploy_sample_data.sh
#   ./scripts/deploy_sample_data.sh --bookings 10000 --customers 7000
#   ./scripts/deploy_sample_data.sh --skip-generate  # Use existing CSVs
#   ./scripts/deploy_sample_data.sh --dry-run        # Show commands only
# ============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
DATA_DIR="$PROJECT_DIR/data"

BOOKINGS=10000
CUSTOMERS=7000
SKIP_GENERATE=false
DRY_RUN=false
SNOWFLAKE_CONNECTION="${SNOWFLAKE_CONNECTION:-aws-east1}"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

print_step() { echo -e "\n${BLUE}==>${NC} $1"; }
print_success() { echo -e "${GREEN}✓${NC} $1"; }
print_warning() { echo -e "${YELLOW}⚠${NC} $1"; }
print_error() { echo -e "${RED}✗${NC} $1"; }

usage() {
    echo "Usage: $0 [OPTIONS]"
    echo ""
    echo "Options:"
    echo "  --bookings N      Number of bookings to generate (default: 10000)"
    echo "  --customers N     Number of unique customers (default: 7000)"
    echo "  --skip-generate   Skip data generation, use existing CSV files"
    echo "  --dry-run         Show commands without executing"
    echo "  --connection NAME Snowflake connection name (default: aws-east1)"
    echo "  -h, --help        Show this help message"
    exit 0
}

while [[ $# -gt 0 ]]; do
    case $1 in
        --bookings) BOOKINGS="$2"; shift 2 ;;
        --customers) CUSTOMERS="$2"; shift 2 ;;
        --skip-generate) SKIP_GENERATE=true; shift ;;
        --dry-run) DRY_RUN=true; shift ;;
        --connection) SNOWFLAKE_CONNECTION="$2"; shift 2 ;;
        -h|--help) usage ;;
        *) echo "Unknown option: $1"; usage ;;
    esac
done

run_cmd() {
    if [ "$DRY_RUN" = true ]; then
        echo "  [DRY-RUN] $*"
    else
        "$@"
    fi
}

echo "============================================"
echo "  IDR Demo - Sample Data Deployment"
echo "============================================"
echo "  Bookings:   $BOOKINGS"
echo "  Customers:  $CUSTOMERS"
echo "  Connection: $SNOWFLAKE_CONNECTION"
echo "============================================"

print_step "Step 1/5: Checking prerequisites..."

if ! command -v python3 &> /dev/null; then
    print_error "python3 not found. Please install Python 3.8+"
    exit 1
fi
print_success "Python3 found: $(python3 --version)"

if ! command -v snow &> /dev/null; then
    print_error "SnowCLI not found. Install with: pip install snowflake-cli-labs"
    exit 1
fi
print_success "SnowCLI found"

print_step "Step 2/5: Installing Python dependencies..."
run_cmd pip install --quiet faker
print_success "Dependencies installed"

print_step "Step 3/5: Generating sample data..."
if [ "$SKIP_GENERATE" = true ]; then
    if [ ! -f "$DATA_DIR/bookings.csv" ] || [ ! -f "$DATA_DIR/loyalty.csv" ]; then
        print_error "CSV files not found in $DATA_DIR. Remove --skip-generate flag."
        exit 1
    fi
    print_warning "Skipping generation, using existing files"
else
    run_cmd python3 "$SCRIPT_DIR/generate_booking_data.py" \
        --bookings "$BOOKINGS" \
        --customers "$CUSTOMERS" \
        --output-dir "$DATA_DIR"
fi
print_success "Data files ready"

print_step "Step 4/5: Uploading CSV files to Snowflake stage..."
run_cmd snow sql -c "$SNOWFLAKE_CONNECTION" -q "USE ROLE ACCOUNTADMIN; CREATE STAGE IF NOT EXISTS IDR_DEMO.RAW_DATA.SAMPLE_DATA_STAGE DIRECTORY = (ENABLE = TRUE);"
run_cmd snow stage copy "$DATA_DIR/bookings.csv" @IDR_DEMO.RAW_DATA.SAMPLE_DATA_STAGE/ -c "$SNOWFLAKE_CONNECTION" --overwrite
run_cmd snow stage copy "$DATA_DIR/loyalty.csv" @IDR_DEMO.RAW_DATA.SAMPLE_DATA_STAGE/ -c "$SNOWFLAKE_CONNECTION" --overwrite
print_success "Files uploaded to stage"

print_step "Step 5/5: Running SQL load script..."
run_cmd snow sql -c "$SNOWFLAKE_CONNECTION" -f "$SCRIPT_DIR/load_sample_data.sql"
print_success "Data loaded"

echo ""
echo "============================================"
print_success "Deployment complete!"
echo "============================================"
echo ""
echo "Next step (optional): Run IDR pipeline"
echo "  snow sql -c $SNOWFLAKE_CONNECTION -q \"CALL IDR_DEMO.STAGING.SP_RUN_IDR_PIPELINE();\""

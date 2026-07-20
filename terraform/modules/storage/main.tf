resource "aws_s3_bucket" "overlays" {
  bucket = "${var.name_prefix}-overlays"
}

resource "aws_s3_bucket" "traces_raw" {
  bucket = "${var.name_prefix}-traces-raw"
}

resource "aws_s3_bucket" "traces" {
  bucket = "${var.name_prefix}-traces"
}

resource "aws_s3_bucket_public_access_block" "all" {
  for_each                = { overlays = aws_s3_bucket.overlays.id, raw = aws_s3_bucket.traces_raw.id, traces = aws_s3_bucket.traces.id }
  bucket                  = each.value
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "traces_raw" {
  bucket = aws_s3_bucket.traces_raw.id
  rule {
    id     = "expire-raw-staging"
    status = "Enabled"
    filter {}
    expiration { days = 14 }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "traces" {
  bucket = aws_s3_bucket.traces.id
  rule {
    id     = "corpus-warm-then-cold"
    status = "Enabled"
    filter {}
    transition {
      days          = 0
      storage_class = "STANDARD_IA"
    }
    transition {
      days          = 365
      storage_class = "DEEP_ARCHIVE"
    }
    # No expiration: the corpus is never deleted (spec §3.7).
  }
}

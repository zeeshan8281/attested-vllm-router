# Auto-loaded by Terraform for the dev environment (both local `terraform apply`
# and the CI deploy workflow). Pins environment-specific values so no caller has
# to remember to pass them.
#
# api_certificate_arn: the ACM cert for api.harnessarena.xyz. If this is ever
# empty the ALB drops its HTTPS :443 listener and stops redirecting :80, so it is
# pinned here rather than passed ad hoc. Renew/replace by updating this value.
api_certificate_arn = "arn:aws:acm:us-east-1:129166769348:certificate/c4fe29da-5e7c-4b7e-ae54-8fbf72cd3b01"
